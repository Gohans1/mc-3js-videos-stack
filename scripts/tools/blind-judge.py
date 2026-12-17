#!/usr/bin/env python3
"""Create anonymized X/Y blind-review bundles with per-judge side shuffling and keep-lower tallying."""

from __future__ import annotations

import argparse
import json
import random
import re
import shutil
import sys
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

MEDIA_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".mp4", ".mov", ".webm", ".wav"}


def _read_json(path: Path) -> object:
    return json.loads(path.read_text(encoding="utf-8-sig"))


def _write_json(path: Path, data: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


_JUDGE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")


def _validate_judge_id(jid: str) -> str:
    clean = jid.strip()
    if not clean or ".." in clean or not _JUDGE_ID_RE.fullmatch(clean):
        raise ValueError(f"Invalid judge id: {jid!r}")
    return clean


def _safe_child_path(base: Path, child: str) -> Path:
    base_resolved = base.resolve()
    target = (base_resolved / child).resolve()
    if not target.is_relative_to(base_resolved):
        raise ValueError(f"Path {child!r} escapes {base}")
    return target


def _collect_pairs(before_path: Path, after_path: Path) -> list[tuple[str, Path, Path]]:
    if before_path.is_file() and after_path.is_file():
        return [("item", before_path, after_path)]
    if before_path.is_dir() and after_path.is_dir():
        b_files = {
            p.name: p
            for p in sorted(before_path.iterdir())
            if p.is_file() and p.suffix.lower() in MEDIA_EXTS
        }
        a_files = {
            p.name: p
            for p in sorted(after_path.iterdir())
            if p.is_file() and p.suffix.lower() in MEDIA_EXTS
        }
        shared = sorted(set(b_files) & set(a_files))
        if not shared:
            raise ValueError(f"No matching media filenames found between {before_path} and {after_path}")
        return [(Path(name).stem, b_files[name], a_files[name]) for name in shared]
    raise ValueError("--before and --after must both be files or both be directories")


def pack_bundle(
    *,
    before: Path,
    after: Path,
    out_dir: Path,
    before_name: str = "before",
    after_name: str = "after",
    judges: tuple[str, ...] = ("j1", "j2"),
    seed: int = 7,
    key_out: Path | None = None,
) -> dict[str, object]:
    """Pack anonymized X/Y blind-review folders with once-per-judge side shuffling."""
    if before_name == after_name:
        raise ValueError("before_name and after_name must be distinct")
    judges = tuple(_validate_judge_id(j) for j in judges)
    if len(judges) < 1:
        raise ValueError("at least one judge id is required")
    if len(set(judges)) != len(judges):
        raise ValueError("Judge ids must be unique")

    pairs = _collect_pairs(before, after)
    out_dir.mkdir(parents=True, exist_ok=True)
    key_path = key_out if key_out is not None else out_dir.parent / f"{out_dir.name}-key.json"
    if key_path.resolve().is_relative_to(out_dir.resolve()):
        raise ValueError("key_out must live outside the judge bundle directory")

    rng = random.Random(seed)
    judge_key: dict[str, dict[str, str]] = {}
    for judge in judges:
        x_name = rng.choice([before_name, after_name])
        y_name = after_name if x_name == before_name else before_name
        judge_key[judge] = {"X": x_name, "Y": y_name}

        j_dir = _safe_child_path(out_dir, judge)
        j_dir.mkdir(parents=True, exist_ok=True)
        manifest_items = []
        for item_id, b_file, a_file in pairs:
            src_map = {before_name: b_file, after_name: a_file}
            x_src = src_map[x_name]
            y_src = src_map[y_name]
            x_dst = j_dir / f"{item_id}-X{x_src.suffix.lower()}"
            y_dst = j_dir / f"{item_id}-Y{y_src.suffix.lower()}"
            shutil.copyfile(x_src, x_dst)
            shutil.copyfile(y_src, y_dst)
            manifest_items.append({"id": item_id, "X": x_dst.name, "Y": y_dst.name})
        _write_json(j_dir / "manifest.json", {"judge": judge, "items": manifest_items})

    key_payload = {
        "seed": seed,
        "beforeName": before_name,
        "afterName": after_name,
        "judges": judge_key,
        "items": [item_id for item_id, _, _ in pairs],
    }
    _write_json(key_path, key_payload)
    return {
        "outDir": str(out_dir),
        "keyFile": str(key_path),
        "judges": list(judges),
        "itemCount": len(pairs),
    }


def _judge_mapping(raw_entry: object, before_name: str, after_name: str) -> tuple[str, str]:
    if isinstance(raw_entry, dict):
        x_name = str(raw_entry["X"])
        y_name = str(raw_entry.get("Y") or (after_name if x_name == before_name else before_name))
        return x_name, y_name
    if isinstance(raw_entry, str) and raw_entry.startswith("X="):
        x_name = raw_entry.split("=", 1)[1].strip()
        y_name = after_name if x_name == before_name else before_name
        return x_name, y_name
    raise ValueError(f"Invalid judge mapping entry in key: {raw_entry!r}")


def _min_criterion(v1: object, v2: object):
    if isinstance(v1, list) and isinstance(v2, list):
        if len(v1) != len(v2):
            raise ValueError("Judge score list lengths differ")
        return [min(float(a), float(b)) for a, b in zip(v1, v2)]
    return min(float(v1), float(v2))


def _criterion_pairs(a_val: object, b_val: object) -> list[tuple[float, float]]:
    if isinstance(a_val, list) != isinstance(b_val, list):
        raise ValueError("Judge score types must match (scalar vs list)")
    if isinstance(a_val, list) and isinstance(b_val, list):
        if len(a_val) != len(b_val):
            raise ValueError("Judge score list lengths differ")
        return [(float(x), float(y)) for x, y in zip(a_val, b_val)]
    return [(float(a_val), float(b_val))]


def _extract_key_judges(key_data: object) -> list[str]:
    if not isinstance(key_data, dict):
        raise ValueError("Key JSON must be an object")
    raw_judges = key_data.get("judges")
    if isinstance(raw_judges, dict):
        return [_validate_judge_id(str(k)) for k in raw_judges.keys()]
    return [
        _validate_judge_id(str(k))
        for k, v in key_data.items()
        if isinstance(v, str) and v.startswith("X=")
    ]


def tally_scores(
    *,
    key_path: Path,
    result_paths: dict[str, Path],
    out_path: Path | None = None,
) -> dict[str, object]:
    """Unshuffle independent blind judge results and keep the lower score per criterion."""
    key_data = _read_json(key_path)
    if not isinstance(key_data, dict):
        raise ValueError("Key JSON must be an object")

    raw_judges = key_data.get("judges")
    if isinstance(raw_judges, dict):
        judge_entries = raw_judges
        before_name = str(key_data.get("beforeName", "before"))
        after_name = str(key_data.get("afterName", "after"))
    else:
        judge_entries = {k: v for k, v in key_data.items() if isinstance(v, str) and v.startswith("X=")}
        before_name = str(key_data.get("beforeName", "before"))
        after_name = str(key_data.get("afterName", "after"))

    judge_ids = list(result_paths.keys())
    if len(judge_ids) != 2:
        raise ValueError(f"Expected 2 judge results, got {len(judge_ids)}")

    per_judge: dict[str, dict[str, object]] = {}
    for jid in judge_ids:
        if jid not in judge_entries:
            raise ValueError(f"Judge {jid!r} missing from key {key_path}")
        x_name, y_name = _judge_mapping(judge_entries[jid], before_name, after_name)
        res = _read_json(result_paths[jid])
        if not isinstance(res, dict) or "X" not in res or "Y" not in res:
            raise ValueError(f"Judge result {result_paths[jid]} must contain 'X' and 'Y'")
        better_raw = str(res.get("better", "tie")).strip().lower()
        better = {"x": x_name, "y": y_name, "tie": "tie"}.get(better_raw, "tie")
        per_judge[jid] = {x_name: res["X"], y_name: res["Y"], "better": better}

    j1, j2 = judge_ids
    s1_b, s2_b = per_judge[j1][before_name], per_judge[j2][before_name]
    s1_a, s2_a = per_judge[j1][after_name], per_judge[j2][after_name]
    if not all(isinstance(d, dict) for d in (s1_b, s2_b, s1_a, s2_a)):
        raise ValueError("Judge candidate scores must be objects keyed by criterion")

    criteria = sorted(set(s1_b.keys()) & set(s2_b.keys()) & set(s1_a.keys()) & set(s2_a.keys()))
    if not criteria:
        raise ValueError("No shared criteria found across both judges and candidates")

    lower_before: dict[str, object] = {}
    lower_after: dict[str, object] = {}
    drifts: list[float] = []
    wins = ties = losses = 0
    total_before = total_after = 0.0

    for crit in criteria:
        low_b = _min_criterion(s1_b[crit], s2_b[crit])
        low_a = _min_criterion(s1_a[crit], s2_a[crit])
        lower_before[crit] = low_b
        lower_after[crit] = low_a
        for bv, av in _criterion_pairs(low_b, low_a):
            total_before += bv
            total_after += av
            if av > bv:
                wins += 1
            elif av == bv:
                ties += 1
            else:
                losses += 1
        for x1, x2 in _criterion_pairs(s1_b[crit], s2_b[crit]) + _criterion_pairs(s1_a[crit], s2_a[crit]):
            drifts.append(abs(x1 - x2))

    report = {
        "beforeName": before_name,
        "afterName": after_name,
        "criteria": criteria,
        "perJudge": per_judge,
        "lower": {before_name: lower_before, after_name: lower_after},
        "totals": {before_name: round(total_before, 4), after_name: round(total_after, 4)},
        "tally": {"wins": wins, "ties": ties, "losses": losses},
        "better": {j1: per_judge[j1]["better"], j2: per_judge[j2]["better"]},
        "pairDrift": {
            "mean": round(sum(drifts) / len(drifts), 4) if drifts else 0.0,
            "max": round(max(drifts), 4) if drifts else 0.0,
        },
    }
    if out_path is not None:
        _write_json(out_path, report)
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Anonymized X/Y blind-review bundler and keep-lower tally tool.")
    sub = parser.add_subparsers(dest="command", required=True)

    p_pack = sub.add_parser("pack", help="Create anonymized X/Y bundles with consistent per-judge side shuffling")
    p_pack.add_argument("--before", type=Path, required=True, help="Before file or directory")
    p_pack.add_argument("--after", type=Path, required=True, help="After file or directory")
    p_pack.add_argument("--out", type=Path, required=True, help="Output bundle directory")
    p_pack.add_argument("--before-name", default="before", help="Label for before candidate (default: before)")
    p_pack.add_argument("--after-name", default="after", help="Label for after candidate (default: after)")
    p_pack.add_argument("--judges", default="j1,j2", help="Comma-separated judge ids (default: j1,j2)")
    p_pack.add_argument("--seed", type=int, default=7, help="RNG seed for side assignment (default: 7)")
    p_pack.add_argument("--key-out", type=Path, default=None, help="Secret key JSON path (outside bundle dir)")
    p_pack.add_argument("--json", action="store_true", help="Print pack summary JSON")

    p_tally = sub.add_parser("tally", help="Unshuffle two judges' scores and keep the lower score per criterion")
    p_tally.add_argument("--key", type=Path, required=True, help="Secret key JSON written by pack")
    p_tally.add_argument("--dir", type=Path, default=None, help="Directory holding j1-result.json and j2-result.json")
    p_tally.add_argument("--results", type=Path, nargs=2, default=None, help="Two judge result JSON files")
    p_tally.add_argument("--out", type=Path, default=None, help="Output scores JSON path")
    p_tally.add_argument("--json", action="store_true", help="Print full tally JSON")

    args = parser.parse_args(argv)
    try:
        if args.command == "pack":
            judges = tuple(j.strip() for j in args.judges.split(",") if j.strip())
            info = pack_bundle(
                before=args.before,
                after=args.after,
                out_dir=args.out,
                before_name=args.before_name,
                after_name=args.after_name,
                judges=judges,
                seed=args.seed,
                key_out=args.key_out,
            )
            if args.json:
                print(json.dumps(info))
            else:
                print(
                    f"Packed {info['itemCount']} item(s) for {', '.join(info['judges'])} in {info['outDir']} "
                    f"(secret key: {info['keyFile']})"
                )
            return 0

        if args.dir is not None or args.results is not None:
            judges = _extract_key_judges(_read_json(args.key))
            if len(judges) != 2:
                raise ValueError(f"Expected 2 judges in key {args.key}, got {len(judges)}")
            if args.dir is not None:
                result_paths = {j: _safe_child_path(args.dir, f"{j}-result.json") for j in judges}
                out_path = args.out or (args.dir / "scores.json")
            else:
                result_paths = {judges[0]: args.results[0], judges[1]: args.results[1]}
                out_path = args.out
        else:
            parser.error("tally requires either --dir or --results <r1.json> <r2.json>")
            return 2

        report = tally_scores(key_path=args.key, result_paths=result_paths, out_path=out_path)
        if args.json:
            print(json.dumps(report))
        else:
            t = report["tally"]
            b_name, a_name = report["beforeName"], report["afterName"]
            print(
                f"{a_name} vs {b_name} (keep-lower): {t['wins']} wins, {t['ties']} ties, {t['losses']} losses; "
                f"totals {report['totals'][a_name]} vs {report['totals'][b_name]}"
            )
        return 0
    except (OSError, ValueError, KeyError, TypeError, json.JSONDecodeError) as exc:
        print(f"blind-judge failed: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
