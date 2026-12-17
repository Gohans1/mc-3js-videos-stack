#!/usr/bin/env python3
"""Offline binary GLB 2.0 validator for rest-cut continuity, >90 deg quaternion jumps, and morph edge strain."""

from __future__ import annotations

import argparse
import json
import math
import struct
import sys
from pathlib import Path

import numpy as np

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

TYPE_SIZES = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}
INT_DTYPES = {5120: "i1", 5121: "u1", 5122: "<i2", 5123: "<u2", 5125: "<u4"}
SPARSE_INDEX_DTYPES = {5121: "u1", 5123: "<u2", 5125: "<u4"}
NORM_SCALES = {5120: 127.0, 5121: 255.0, 5122: 32767.0, 5123: 65535.0}
REST_TOLERANCES = {
    "translation": 0.1,
    "rotation": 0.1,
    "weights": 0.001,
    "scale": 0.0001,
}


def _require(cond: bool, detail: str) -> None:
    if not cond:
        raise ValueError(detail)


def _read_glb(path: Path) -> tuple[dict, bytes | memoryview]:
    data = path.read_bytes()
    _require(len(data) >= 20, "File too small to be a GLB 2.0 container")
    magic, version, length, json_len, json_kind = struct.unpack("<4sIII4s", data[:20])
    _require(
        magic == b"glTF" and version == 2 and json_kind == b"JSON" and length == len(data),
        "Invalid GLB 2.0 header",
    )
    _require(20 + json_len <= len(data), "Truncated JSON chunk")
    doc = json.loads(data[20 : 20 + json_len].decode("utf-8"))
    pos = 20 + json_len
    if pos == len(data):
        return doc, b""
    _require(pos + 8 <= len(data), "Truncated BIN chunk header")
    bin_len, bin_kind = struct.unpack("<I4s", data[pos : pos + 8])
    _require(bin_kind == b"BIN\0" and pos + 8 + bin_len <= len(data), "Invalid BIN chunk")
    return doc, memoryview(data)[pos + 8 : pos + 8 + bin_len]


def _read_accessor(doc: dict, raw: bytes | memoryview, index: int, *, expected_type: str | None = None) -> np.ndarray:
    acc = doc["accessors"][index]
    if expected_type is not None:
        _require(acc["type"] == expected_type, f"Expected {expected_type} accessor, got {acc['type']}")
    comp = acc["componentType"]
    count = int(acc["count"])
    width = TYPE_SIZES[acc["type"]]
    _require(0 < count <= 10_000_000, f"Invalid accessor count: {count}")

    def view_array(bv_idx: int, byte_offset: int, n: int, w: int, dtype: str) -> np.ndarray:
        bv = doc["bufferViews"][bv_idx]
        _require(
            bv.get("buffer", 0) == 0 and "EXT_meshopt_compression" not in bv.get("extensions", {}),
            "Compressed bufferView unsupported; inspect an uncompressed GLB",
        )
        item_size = np.dtype(dtype).itemsize
        stride = bv.get("byteStride", item_size * w)
        vo = bv.get("byteOffset", 0)
        start = vo + byte_offset
        _require(
            stride >= item_size * w
            and 0 <= vo <= start
            and start + (n - 1) * stride + item_size * w <= vo + bv["byteLength"] <= len(raw),
            "Accessor buffer range out of bounds",
        )
        return np.ndarray((n, w), dtype=dtype, buffer=raw, offset=start, strides=(stride, item_size)).copy()

    if "bufferView" in acc:
        if comp == 5126:
            dtype = "<f4"
        elif comp in INT_DTYPES:
            dtype = INT_DTYPES[comp]
        else:
            raise ValueError(f"Unsupported accessor componentType {comp}")
        out = view_array(acc["bufferView"], acc.get("byteOffset", 0), count, width, dtype)
    else:
        _require(comp == 5126, f"Zero-filled accessor without bufferView must be float32, got {comp}")
        out = np.zeros((count, width), dtype=np.float32)

    if "sparse" in acc:
        _require(comp == 5126, "Sparse accessor values must be float32")
        sp = acc["sparse"]
        idx_comp = sp["indices"]["componentType"]
        _require(idx_comp in SPARSE_INDEX_DTYPES, f"Unsupported sparse index componentType {idx_comp}")
        ids = view_array(
            sp["indices"]["bufferView"],
            sp["indices"].get("byteOffset", 0),
            int(sp["count"]),
            1,
            SPARSE_INDEX_DTYPES[idx_comp],
        )[:, 0]
        _require(len(ids) == 0 or (np.all(ids[1:] > ids[:-1]) and int(ids[-1]) < count), "Invalid sparse indices")
        vals = view_array(
            sp["values"]["bufferView"],
            sp["values"].get("byteOffset", 0),
            int(sp["count"]),
            width,
            "<f4",
        )
        out[ids] = vals
    if acc.get("normalized") and comp in NORM_SCALES:
        scaled = out.astype(np.float64) / NORM_SCALES[comp]
        return np.maximum(scaled, -1.0) if comp in (5120, 5122) else scaled
    return out


def _quat_angle_deg(q0: np.ndarray, q1: np.ndarray) -> float:
    n0 = float(np.linalg.norm(q0))
    n1 = float(np.linalg.norm(q1))
    if n0 <= 1e-12 or n1 <= 1e-12:
        return 0.0
    dot = min(1.0, abs(float(np.dot(q0, q1))) / (n0 * n1))
    return math.degrees(2.0 * math.acos(dot))


def _compare_rest_cut(a_name: str, a_ends: dict, b_name: str, b_ends: dict) -> dict[str, object]:
    shared = sorted(set(a_ends.keys()) & set(b_ends.keys()))
    worst = {"translation": 0.0, "rotation": 0.0, "weights": 0.0, "scale": 0.0}
    for key in shared:
        u = a_ends[key][1]
        v = b_ends[key][0]
        path = key[1]
        if path == "rotation":
            diff = _quat_angle_deg(u, v)
        elif path == "translation":
            diff = float(np.linalg.norm(u - v)) * 1000.0
        else:
            diff = float(np.max(np.abs(u - v)))
        worst[path] = max(worst[path], diff)

    violations = [
        {"channel": ch, "delta": round(worst[ch], 6), "tolerance": tol}
        for ch, tol in REST_TOLERANCES.items()
        if worst[ch] > tol
    ]
    return {
        "from": a_name,
        "to": b_name,
        "sharedChannels": len(shared),
        "translationMm": round(worst["translation"], 6),
        "rotationDeg": round(worst["rotation"], 6),
        "weights": round(worst["weights"], 6),
        "scale": round(worst["scale"], 6),
        "ok": len(violations) == 0,
        "violations": violations,
    }


def _morph_strain_audit(doc: dict, raw: bytes | memoryview, max_strain_p99: float) -> list[dict[str, object]]:
    reports: list[dict[str, object]] = []
    for mesh_idx, mesh in enumerate(doc.get("meshes", [])):
        mesh_name = mesh.get("name") or f"mesh_{mesh_idx}"
        target_names = mesh.get("extras", {}).get("targetNames") if isinstance(mesh.get("extras"), dict) else None
        for prim_idx, prim in enumerate(mesh.get("primitives", [])):
            targets = prim.get("targets") or []
            if not targets or prim.get("mode", 4) != 4:
                continue
            pos_idx = prim.get("attributes", {}).get("POSITION")
            if pos_idx is None:
                continue
            pos = _read_accessor(doc, raw, pos_idx, expected_type="VEC3").astype(np.float64)
            _require(np.isfinite(pos).all(), f"Non-finite base positions on {mesh_name}[{prim_idx}]")
            if "indices" in prim:
                indices = _read_accessor(doc, raw, prim["indices"], expected_type="SCALAR").ravel().astype(np.int64)
            else:
                indices = np.arange(len(pos), dtype=np.int64)
            tri_count = len(indices) // 3
            if tri_count == 0:
                continue
            tris = indices[: tri_count * 3].reshape(-1, 3)
            e01 = np.sort(tris[:, [0, 1]], axis=1)
            e12 = np.sort(tris[:, [1, 2]], axis=1)
            e20 = np.sort(tris[:, [2, 0]], axis=1)
            edges = np.unique(np.vstack([e01, e12, e20]), axis=0)
            ref_len = np.linalg.norm(pos[edges[:, 0]] - pos[edges[:, 1]], axis=1)
            keep = ref_len > 0.002
            if not np.any(keep):
                keep = ref_len > 1e-6
            if not np.any(keep):
                continue
            edges = edges[keep]
            ref_len = ref_len[keep]

            for t_idx, target in enumerate(targets):
                if "POSITION" not in target:
                    continue
                delta = _read_accessor(doc, raw, target["POSITION"], expected_type="VEC3").astype(np.float64)
                _require(np.isfinite(delta).all(), f"Non-finite morph delta on {mesh_name}[{prim_idx}] target {t_idx}")
                posed = pos + delta
                posed_len = np.linalg.norm(posed[edges[:, 0]] - posed[edges[:, 1]], axis=1)
                strain = np.abs(posed_len / ref_len - 1.0)
                p99 = float(np.percentile(strain, 99))
                mean_s = float(np.mean(strain))
                max_s = float(np.max(strain))
                t_name = (
                    target_names[t_idx]
                    if isinstance(target_names, list) and t_idx < len(target_names)
                    else f"target_{t_idx}"
                )
                reports.append({
                    "mesh": mesh_name,
                    "primitive": prim_idx,
                    "target": t_name,
                    "edges": int(len(edges)),
                    "meanStrain": round(mean_s, 6),
                    "p99Strain": round(p99, 6),
                    "maxStrain": round(max_s, 6),
                    "warn": p99 > max_strain_p99,
                })
    return reports


def audit_glb(
    path: Path,
    *,
    rest_cuts: list[tuple[str, str]] = (),
    check_loops: bool = False,
    max_jump_deg: float = 90.0,
    max_strain_p99: float = 0.25,
) -> dict[str, object]:
    """Validate animations, quaternion jumps, rest-cut continuity, and morph edge strain in a GLB 2.0 file."""
    doc, raw = _read_glb(path)
    nodes = doc.get("nodes", [])
    animations = doc.get("animations", [])
    clips_out: dict[str, dict[str, object]] = {}
    clip_ends: dict[str, dict[tuple[int, str], tuple[np.ndarray, np.ndarray]]] = {}
    over_90: list[dict[str, object]] = []
    errors: list[str] = []
    warnings: list[str] = []

    for clip_idx, clip in enumerate(animations):
        name = clip.get("name") or f"clip_{clip_idx}"
        ends: dict[tuple[int, str], tuple[np.ndarray, np.ndarray]] = {}
        times_cache: dict[int, np.ndarray] = {}
        highest_deg = 0.0
        fastest_joint = ""
        weight_nodes: set[str] = set()
        max_duration = 0.0

        for ch in clip.get("channels", []):
            target = ch.get("target") or {}
            if "node" not in target or "path" not in target:
                continue
            node_idx = int(target["node"])
            t_path = str(target["path"])
            if not (0 <= node_idx < len(nodes)):
                errors.append(f"{name}: node index {node_idx} out of range")
                continue
            node_name = nodes[node_idx].get("name", f"node_{node_idx}")
            key = (node_idx, t_path)
            if key in ends:
                errors.append(f"{name}: duplicate channel for {node_name}.{t_path}")
                continue

            sampler = clip["samplers"][ch["sampler"]]
            interp = sampler.get("interpolation", "LINEAR")
            if interp not in ("LINEAR", "STEP", "CUBICSPLINE"):
                errors.append(f"{name}: unsupported interpolation {interp!r} on {node_name}.{t_path}")
                continue

            tid = int(sampler["input"])
            if tid not in times_cache:
                t = _read_accessor(doc, raw, tid, expected_type="SCALAR").ravel()
                if not (np.isfinite(t).all() and t[0] >= -1e-7 and (len(t) < 2 or np.all(np.diff(t) > 0))):
                    errors.append(f"{name}: invalid or non-monotonic key times on {node_name}.{t_path}")
                times_cache[tid] = t
            t_arr = times_cache[tid]
            max_duration = max(max_duration, float(t_arr[-1]))

            out_idx = int(sampler["output"])
            out_acc = doc["accessors"][out_idx]
            y_raw = _read_accessor(doc, raw, out_idx)
            if not np.isfinite(y_raw).all():
                errors.append(f"{name}: non-finite channel values on {node_name}.{t_path}")
                continue
            if interp == "CUBICSPLINE":
                flat = y_raw.reshape(-1)
                k = len(t_arr)
                _require(k > 0 and flat.size % (3 * k) == 0, f"{name}: invalid CUBICSPLINE output length on {node_name}")
                y = flat.reshape(k, 3, -1)[:, 1, :]
            else:
                k = len(t_arr)
                _require(k > 0 and y_raw.size % k == 0, f"{name}: invalid output length on {node_name}")
                y = y_raw.reshape(k, -1)

            if t_path == "rotation":
                if y.shape[1] != 4:
                    errors.append(f"{name}: rotation channel on {node_name} is not VEC4")
                    continue
                norms = np.linalg.norm(y, axis=1)
                is_8bit_norm = bool(out_acc.get("normalized")) and out_acc.get("componentType") in (5120, 5121)
                norm_tol = 0.012 if is_8bit_norm else 0.002
                if np.max(np.abs(norms - 1.0)) >= norm_tol:
                    errors.append(f"{name}: unnormalized quaternion on {node_name}")
                if len(y) > 1:
                    v = y.astype(np.float64) / np.maximum(norms[:, None], 1e-12)
                    dots = np.clip(np.abs(np.sum(v[1:] * v[:-1], axis=1)), 0.0, 1.0)
                    angles = np.degrees(2.0 * np.arccos(dots))
                    peak = float(np.max(angles))
                    if peak > highest_deg:
                        highest_deg = peak
                        fastest_joint = node_name
                    if peak > max_jump_deg:
                        over_90.append({"clip": name, "joint": node_name, "deg": round(peak, 4)})
                        warnings.append(
                            f"{name}: quaternion step {peak:.2f} deg on {node_name} exceeds {max_jump_deg:g} deg"
                        )
            elif t_path == "weights":
                weight_nodes.add(node_name)
                mesh_idx = nodes[node_idx].get("mesh") if 0 <= node_idx < len(nodes) else None
                if mesh_idx is not None:
                    prims = doc["meshes"][mesh_idx]["primitives"]
                    if prims and "targets" in prims[0] and len(prims[0]["targets"]) != y.shape[1]:
                        errors.append(f"{name}: weight width mismatch on {node_name}")
            elif t_path in ("translation", "scale"):
                if y.shape[1] != 3:
                    errors.append(f"{name}: {t_path} channel on {node_name} is not VEC3")
                    continue
            ends[key] = (y[0].astype(np.float64), y[-1].astype(np.float64))

        clip_ends[name] = ends
        clips_out[name] = {
            "seconds": round(max_duration, 5),
            "channels": len(ends),
            "morphs": sorted(weight_nodes),
            "largestRotationStepDeg": round(highest_deg, 4),
            "joint": fastest_joint,
        }

    rest_reports: list[dict[str, object]] = []
    cut_pairs = list(rest_cuts)
    if check_loops:
        for cname in clips_out:
            cut_pairs.append((cname, cname))
    for a_name, b_name in cut_pairs:
        if a_name not in clip_ends or b_name not in clip_ends:
            errors.append(f"Rest cut references missing clip: {a_name} -> {b_name}")
            continue
        rep = _compare_rest_cut(a_name, clip_ends[a_name], b_name, clip_ends[b_name])
        rest_reports.append(rep)
        if not rep["ok"]:
            for v in rep["violations"]:
                errors.append(
                    f"Rest cut {a_name} -> {b_name} {v['channel']} jump {v['delta']} > {v['tolerance']}"
                )

    morph_reports = _morph_strain_audit(doc, raw, max_strain_p99)
    for mr in morph_reports:
        if mr["warn"]:
            warnings.append(
                f"{mr['mesh']}:{mr['target']} edge strain p99={mr['p99Strain']} exceeds {max_strain_p99:g}"
            )

    ok = len(errors) == 0
    return {
        "ok": ok,
        "file": str(path),
        "clips": clips_out,
        "over90DegSteps": over_90,
        "restCuts": rest_reports,
        "morphStrain": morph_reports,
        "warnings": warnings,
        "errors": errors,
    }


def _parse_rest_cuts(cut_args: list[str], cuts_file: Path | None) -> list[tuple[str, str]]:
    pairs: list[tuple[str, str]] = []
    for raw in cut_args:
        if "->" in raw:
            a, b = raw.split("->", 1)
        elif ":" in raw:
            a, b = raw.split(":", 1)
        else:
            raise ValueError(f"--rest-cut must be A:B or A->B, got {raw!r}")
        pairs.append((a.strip(), b.strip()))
    if cuts_file is not None:
        loaded = json.loads(cuts_file.read_text(encoding="utf-8-sig"))
        if not isinstance(loaded, list):
            raise ValueError("--rest-cuts file must contain a JSON array of [from, to] pairs")
        for row in loaded:
            if not isinstance(row, list) or len(row) != 2:
                raise ValueError(f"Invalid rest cut entry: {row!r}")
            pairs.append((str(row[0]), str(row[1])))
    return pairs


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Validate GLB 2.0 animations, rest cuts, quaternion steps, and morph edge strain.")
    parser.add_argument("model", type=Path, help="Path to uncompressed binary .glb file")
    parser.add_argument("--rest-cut", action="append", default=[], help="Rest-cut pair A:B or A->B (repeatable)")
    parser.add_argument("--rest-cuts", type=Path, default=None, help="JSON file of [[clipA, clipB], ...] pairs")
    parser.add_argument("--check-loops", action="store_true", help="Check start-to-end loop closure on every clip")
    parser.add_argument("--max-jump-deg", type=float, default=90.0, help="Quaternion step warning threshold in degrees")
    parser.add_argument("--max-strain-p99", type=float, default=0.25, help="Morph edge strain p99 warning threshold")
    parser.add_argument("--strict", action="store_true", help="Exit 1 on warnings as well as errors")
    parser.add_argument("--json", action="store_true", help="Emit JSON output (default)")
    args = parser.parse_args(argv)

    try:
        cuts = _parse_rest_cuts(args.rest_cut, args.rest_cuts)
        report = audit_glb(
            args.model,
            rest_cuts=cuts,
            check_loops=args.check_loops,
            max_jump_deg=args.max_jump_deg,
            max_strain_p99=args.max_strain_p99,
        )
    except (OSError, ValueError, KeyError, IndexError, TypeError, struct.error, json.JSONDecodeError) as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, indent=2))
        return 1

    print(json.dumps(report, indent=2))
    if not report["ok"] or (args.strict and report["warnings"]):
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
