from __future__ import annotations

import argparse
import json
import math
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf

HERE = Path(__file__).resolve().parent
POST_PY = HERE / "post-process.py"
DEFAULT_MAX_F0_ST = 0.9


def _validate_finite(name: str, value: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(float(value)):
        raise ValueError(f"{name} must be a finite number, got {value!r}.")
    return float(value)


def _validate_non_negative(name: str, value: float) -> float:
    val = _validate_finite(name, value)
    if val < 0.0:
        raise ValueError(f"{name} must be >= 0, got {value!r}.")
    return val


def _validate_positive_int(name: str, value: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
        raise ValueError(f"{name} must be a positive integer, got {value!r}.")
    return value


def load_mono(path: Path) -> tuple[np.ndarray, int]:
    data, sr = sf.read(str(path), dtype="float32")
    if data.ndim > 1:
        data = data.mean(axis=1)
    return data, int(sr)


def estimate_f0(
    audio: np.ndarray, sr: int, fmin: float = 70.0, fmax: float = 320.0
) -> tuple[float | None, float | None]:
    win = int(sr * 0.04)
    hop = int(sr * 0.015)
    min_lag = max(1, int(sr / fmax))
    max_lag = min(win - 1, int(sr / fmin))
    if len(audio) < win or max_lag <= min_lag:
        return None, None
    f0s: list[float] = []
    for i in range(0, len(audio) - win, hop):
        frame = audio[i : i + win]
        rms = float(np.sqrt(np.mean(frame * frame)))
        if rms < 0.015:
            continue
        centered = frame - float(np.mean(frame))
        corr = np.correlate(centered, centered, mode="full")[win - 1 :]
        if corr[0] <= 1e-9:
            continue
        seg = corr[min_lag:max_lag]
        if len(seg) == 0:
            continue
        peak_idx = int(np.argmax(seg))
        if float(seg[peak_idx] / corr[0]) > 0.45:
            f0s.append(sr / float(min_lag + peak_idx))
    if len(f0s) < 5:
        return None, None
    arr = np.asarray(f0s, dtype=np.float64)
    med = float(np.median(arr))
    p10, p90 = np.percentile(arr, [10, 90])
    rng_st = float(12.0 * math.log2(max(float(p90), 1.0) / max(float(p10), 1.0)))
    return round(med, 1), round(rng_st, 2)


def find_silent_troughs(
    audio: np.ndarray, sr: int, min_sil_ms: int = 160, thresh_db: float = -42.0
) -> list[dict[str, float | int]]:
    _validate_positive_int("min_sil_ms", min_sil_ms)
    _validate_finite("thresh_db", thresh_db)
    hop = max(1, int(sr * 0.01))
    hop_sec = hop / float(sr)
    win = max(1, int(sr * 0.02))
    thresh = 10.0 ** (thresh_db / 20.0)
    silent = [
        float(np.sqrt(np.mean(audio[i : i + win] ** 2))) < thresh
        for i in range(0, max(0, len(audio) - win), hop)
    ]
    troughs: list[dict[str, float | int]] = []
    start: int | None = None
    for idx, is_s in enumerate(silent):
        if is_s and start is None:
            start = idx
        elif not is_s and start is not None:
            dur_ms = int(round((idx - start) * hop_sec * 1000.0))
            if dur_ms >= min_sil_ms and start > 5:
                mid_sec = round(((start + idx) / 2.0) * hop_sec, 3)
                troughs.append({"mid_sec": mid_sec, "dur_ms": dur_ms})
            start = None
    return troughs


def semitones_between(a_hz: float, b_hz: float) -> float:
    return 12.0 * math.log2(max(a_hz, 1.0) / max(b_hz, 1.0))


def largest_f0_compatible_indices(
    indexed_f0s: list[tuple[int, float]], max_f0_st: float
) -> set[int]:
    max_f0_st = _validate_non_negative("max_f0_st", max_f0_st)
    if not indexed_f0s:
        return set()
    ordered = sorted(indexed_f0s, key=lambda x: x[1])
    overall_med = float(np.median([f for _, f in ordered]))
    best_indices: set[int] = set()
    best_span = float("inf")
    best_dist = float("inf")
    n = len(ordered)
    for left in range(n):
        right = left
        while (
            right + 1 < n
            and semitones_between(ordered[right + 1][1], ordered[left][1]) <= max_f0_st + 1e-9
        ):
            right += 1
        window = ordered[left : right + 1]
        span = semitones_between(window[-1][1], window[0][1])
        dist = abs(semitones_between(float(np.median([f for _, f in window])), overall_med))
        if (
            len(window) > len(best_indices)
            or (len(window) == len(best_indices) and (span < best_span - 1e-6 or (abs(span - best_span) <= 1e-6 and dist < best_dist)))
        ):
            best_indices = {idx for idx, _ in window}
            best_span = span
            best_dist = dist
    return best_indices


def inspect_takes(
    paths: list[Path], min_sil_ms: int, thresh_db: float, max_f0_st: float
) -> dict[str, Any]:
    min_sil_ms = _validate_positive_int("min_sil_ms", min_sil_ms)
    thresh_db = _validate_finite("thresh_db", thresh_db)
    max_f0_st = _validate_non_negative("max_f0_st", max_f0_st)
    raw_rows: list[dict[str, Any]] = []
    indexed_f0s: list[tuple[int, float]] = []
    for idx, path in enumerate(paths):
        data, sr = load_mono(path)
        f0_med, range_st = estimate_f0(data, sr)
        qlen = len(data) // 4
        quarter_f0 = [
            estimate_f0(data[q * qlen : (q + 1) * qlen], sr)[0] if qlen > 0 else None
            for q in range(4)
        ]
        if f0_med is not None:
            indexed_f0s.append((idx, f0_med))
        raw_rows.append(
            {
                "path": str(path),
                "name": path.name,
                "sr": sr,
                "dur_sec": round(len(data) / float(sr), 2),
                "f0_med_hz": f0_med,
                "range_st": range_st,
                "quarter_f0_hz": quarter_f0,
                "troughs": find_silent_troughs(data, sr, min_sil_ms=min_sil_ms, thresh_db=thresh_db),
            }
        )
    compatible_set = largest_f0_compatible_indices(indexed_f0s, max_f0_st)
    compat_f0s = [f for idx, f in indexed_f0s if idx in compatible_set]
    ref_f0 = float(np.median(compat_f0s)) if compat_f0s else None
    compat_span_st = (
        round(semitones_between(max(compat_f0s), min(compat_f0s)), 2) if len(compat_f0s) >= 2 else 0.0
    )
    for idx, row in enumerate(raw_rows):
        if ref_f0 is not None and row["f0_med_hz"] is not None:
            delta = round(semitones_between(row["f0_med_hz"], ref_f0), 2)
            row["delta_st"] = delta
            row["f0_compatible"] = idx in compatible_set
        else:
            row["delta_st"] = None
            row["f0_compatible"] = False
    return {
        "reference_f0_hz": round(ref_f0, 1) if ref_f0 is not None else None,
        "max_f0_st": max_f0_st,
        "compatible_span_st": compat_span_st,
        "takes": raw_rows,
    }


def _resolve_seg_path(raw_p: str, spec_dir: Path) -> Path:
    p = Path(raw_p)
    return (p if p.is_absolute() else spec_dir / p).resolve()


def comp_takes(
    spec_path: Path,
    out_path: Path,
    gap_ms: float,
    fade_ms: float,
    max_f0_st: float,
    allow_f0_mismatch: bool,
    post_preset: str | None,
    trim_over_ms: float | None = None,
    target_gap_ms: float | None = None,
) -> dict[str, Any]:
    gap_ms = _validate_non_negative("gap_ms", gap_ms)
    fade_ms = _validate_non_negative("fade_ms", fade_ms)
    max_f0_st = _validate_non_negative("max_f0_st", max_f0_st)
    if (trim_over_ms is not None or target_gap_ms is not None) and not post_preset:
        raise ValueError("--trim-over-ms and --target-gap-ms require --post-preset.")
    if trim_over_ms is not None:
        trim_over_ms = _validate_non_negative("trim_over_ms", trim_over_ms)
    if target_gap_ms is not None:
        target_gap_ms = _validate_non_negative("target_gap_ms", target_gap_ms)
    if trim_over_ms is not None and target_gap_ms is not None and target_gap_ms > trim_over_ms:
        raise ValueError(f"target_gap_ms ({target_gap_ms}) must be <= trim_over_ms ({trim_over_ms}).")

    spec = json.loads(spec_path.read_text(encoding="utf-8"))
    if not isinstance(spec, dict):
        raise ValueError("comp spec must be a JSON object with a 'segments' list.")
    segments = spec.get("segments")
    if not isinstance(segments, list) or not segments:
        raise ValueError("comp spec must contain a non-empty 'segments' list.")

    loaded: dict[Path, tuple[np.ndarray, int, float | None]] = {}
    sr_ref: int | None = None
    for idx, seg in enumerate(segments):
        if not isinstance(seg, dict):
            raise ValueError(f"segment[{idx}] must be a JSON object.")
        raw_p = seg.get("path")
        if not isinstance(raw_p, str) or not raw_p.strip():
            raise ValueError(f"segment[{idx}] must define a non-empty 'path'.")
        p = _resolve_seg_path(raw_p, spec_path.parent)
        if p not in loaded:
            data, sr = load_mono(p)
            if sr_ref is None:
                sr_ref = sr
            elif sr != sr_ref:
                raise ValueError(f"sample rate mismatch: {p.name} is {sr} Hz vs {sr_ref} Hz.")
            f0_med, _ = estimate_f0(data, sr)
            loaded[p] = (data, sr, f0_med)

    if len(loaded) >= 2 and not allow_f0_mismatch:
        unmeasured = [p.name for p, (_, _, f0) in loaded.items() if f0 is None]
        if unmeasured:
            raise ValueError(
                f"F0 could not be measured for multi-source comp take(s): {', '.join(unmeasured)}. "
                "Drop silent/unvoiced takes or pass --allow-f0-mismatch."
            )
    f0_values = [(p.name, f0) for p, (_, _, f0) in loaded.items() if f0 is not None]
    if len(f0_values) >= 2:
        low_name, low_f0 = min(f0_values, key=lambda x: x[1])
        high_name, high_f0 = max(f0_values, key=lambda x: x[1])
        span_st = abs(semitones_between(high_f0, low_f0))
        if span_st > max_f0_st + 1e-9 and not allow_f0_mismatch:
            raise ValueError(
                f"F0 mismatch across comp sources: {low_name} ({low_f0:.1f} Hz) vs "
                f"{high_name} ({high_f0:.1f} Hz) = {span_st:.2f} st > {max_f0_st:.2f} st limit. "
                "Drop outlier takes or pass --allow-f0-mismatch."
            )

    assert sr_ref is not None
    pieces: list[np.ndarray] = []
    fade_samples = int(sr_ref * fade_ms / 1000.0)
    for idx, seg in enumerate(segments):
        p = _resolve_seg_path(seg["path"], spec_path.parent)
        data, sr, _ = loaded[p]
        start_raw = seg.get("start_sec", 0.0)
        start_sec = _validate_finite(f"segment[{idx}].start_sec", start_raw)
        end_raw = seg.get("end_sec")
        end_sec = (
            _validate_finite(f"segment[{idx}].end_sec", end_raw)
            if end_raw is not None
            else len(data) / float(sr)
        )
        if start_sec < 0 or end_sec <= start_sec:
            raise ValueError(f"segment[{idx}] has invalid bounds [{start_sec}, {end_sec}].")
        s_idx = max(0, int(round(start_sec * sr)))
        e_idx = min(len(data), int(round(end_sec * sr)))
        chunk = data[s_idx:e_idx].copy()
        if len(chunk) == 0:
            raise ValueError(f"segment[{idx}] produced empty audio.")
        fade = min(fade_samples, len(chunk) // 4)
        if fade > 0:
            ramp = (0.5 * (1.0 - np.cos(np.linspace(0.0, np.pi, fade)))).astype(np.float32)
            chunk[:fade] *= ramp
            chunk[-fade:] *= ramp[::-1]
        pieces.append(chunk)

    gap = np.zeros(int(sr_ref * gap_ms / 1000.0), dtype=np.float32)
    joined: list[np.ndarray] = []
    for i, piece in enumerate(pieces):
        if i > 0 and len(gap) > 0:
            joined.append(gap)
        joined.append(piece)
    combined = np.concatenate(joined)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    if post_preset:
        with tempfile.TemporaryDirectory() as td:
            raw_tmp = Path(td) / "comp_raw.wav"
            sf.write(str(raw_tmp), combined, sr_ref, subtype="PCM_16")
            cmd = [
                sys.executable,
                str(POST_PY),
                str(raw_tmp),
                str(out_path),
                "--preset",
                post_preset,
            ]
            if trim_over_ms is not None:
                cmd.extend(["--trim-over-ms", str(trim_over_ms)])
            if target_gap_ms is not None:
                cmd.extend(["--target-gap-ms", str(target_gap_ms)])
            proc = subprocess.run(cmd, capture_output=True, text=True)
            if proc.returncode != 0:
                raise RuntimeError(f"post-process.py failed: {proc.stderr or proc.stdout}")
    else:
        fd, tmp_name = tempfile.mkstemp(prefix=".comp-", suffix=".wav", dir=str(out_path.parent))
        os.close(fd)
        tmp_path = Path(tmp_name)
        try:
            sf.write(str(tmp_path), combined, sr_ref, subtype="PCM_16")
            tmp_path.replace(out_path)
        finally:
            if tmp_path.exists():
                tmp_path.unlink()

    info = sf.info(str(out_path))
    return {
        "out": str(out_path),
        "dur_sec": round(info.duration, 2),
        "segments": len(segments),
        "sources": len(loaded),
        "post_preset": post_preset,
        "trim_over_ms": trim_over_ms,
        "target_gap_ms": target_gap_ms,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Inspect multi-take TTS F0/troughs and splice F0-compatible beats cleanly."
    )
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_ins = sub.add_parser(
        "inspect",
        help="Measure F0, pitch range, quarter trajectory, silent troughs, and pairwise-compatible cluster.",
    )
    p_ins.add_argument("wavs", nargs="+", type=Path, help="WAV take files to inspect.")
    p_ins.add_argument("--min-sil-ms", type=int, default=160)
    p_ins.add_argument("--thresh-db", type=float, default=-42.0)
    p_ins.add_argument(
        "--max-f0-st",
        type=float,
        default=DEFAULT_MAX_F0_ST,
        help="Max pairwise F0 span (semitones) across compatible takes (default: 0.9).",
    )
    p_ins.add_argument("--json", action="store_true")

    p_comp = sub.add_parser(
        "comp",
        help="Splice chosen beats from F0-compatible takes at silent troughs.",
    )
    p_comp.add_argument("spec", type=Path, help="JSON file with segments: [{path, start_sec, end_sec?}].")
    p_comp.add_argument("--out", type=Path, required=True, help="Output WAV path.")
    p_comp.add_argument("--gap-ms", type=float, default=140.0)
    p_comp.add_argument("--fade-ms", type=float, default=20.0)
    p_comp.add_argument(
        "--max-f0-st",
        type=float,
        default=DEFAULT_MAX_F0_ST,
        help="Max pairwise F0 span (semitones) allowed across source takes (default: 0.9).",
    )
    p_comp.add_argument("--allow-f0-mismatch", action="store_true")
    p_comp.add_argument(
        "--post-preset",
        choices=["rasalgethi", "zeno", "koda"],
        default=None,
        help="Optionally run post-process.py after comping (pass --trim-over-ms / --target-gap-ms for Recipe A 320/220 ms).",
    )
    p_comp.add_argument("--trim-over-ms", type=float, default=None, help="Forwarded to post-process.py when --post-preset is set.")
    p_comp.add_argument("--target-gap-ms", type=float, default=None, help="Forwarded to post-process.py when --post-preset is set.")

    args = parser.parse_args(argv)
    try:
        if args.cmd == "inspect":
            report = inspect_takes(args.wavs, args.min_sil_ms, args.thresh_db, args.max_f0_st)
            if args.json:
                print(json.dumps(report, indent=2))
            else:
                ref_s = f"{report['reference_f0_hz']} Hz" if report["reference_f0_hz"] is not None else "n/a"
                print(
                    f"Reference F0: {ref_s} (max span {report['max_f0_st']} st, compatible span {report['compatible_span_st']} st)"
                )
                for r in report["takes"]:
                    flag = "OK" if r["f0_compatible"] else "OUTLIER"
                    f0_s = f"{r['f0_med_hz']}Hz" if r["f0_med_hz"] is not None else "n/a"
                    delta_s = f"{r['delta_st']:+}st" if r["delta_st"] is not None else "n/a"
                    rng_s = f"{r['range_st']}st" if r["range_st"] is not None else "n/a"
                    print(
                        f"  [{flag:7s}] {r['name']:36s} dur={r['dur_sec']:5.2f}s  "
                        f"F0={f0_s} ({delta_s})  range={rng_s}  troughs={len(r['troughs'])}"
                    )
            return 0
        res = comp_takes(
            args.spec,
            args.out,
            args.gap_ms,
            args.fade_ms,
            args.max_f0_st,
            args.allow_f0_mismatch,
            args.post_preset,
            args.trim_over_ms,
            args.target_gap_ms,
        )
        print(json.dumps(res, indent=2))
        return 0
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
