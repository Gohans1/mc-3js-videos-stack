"""Shortlist sound effects for confirmed reference cues with the local Earshot cache."""
import argparse
import hashlib
import importlib.util
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time


def options(argv):
    parser = argparse.ArgumentParser(prog="bun run mix match-ref", description=__doc__, allow_abbrev=False)
    parser.add_argument("plan", type=Path, help="JSON with reference, pools and cues; paths relative to the film")
    parser.add_argument("--seconds", type=int, default=300, help="stop after this many seconds; rerun to resume (default 300)")
    args = parser.parse_args(argv)
    if not 1 <= args.seconds <= 1800:
        parser.error("--seconds must be between 1 and 1800")
    return parser, args


def audio_path(value):
    if not isinstance(value, str) or not value.strip() or not Path(value).is_file():
        raise ValueError(f"expected a local audio file, got {value!r}")
    return Path(value).resolve().as_posix()


def plan_for(path):
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    if not isinstance(data, dict) or not isinstance(data.get("pools"), dict) or not isinstance(data.get("cues"), list):
        raise ValueError("plan needs reference, pools (object), and cues (array)")
    ref = audio_path(data.get("reference"))
    pools = {}
    for name, items in data["pools"].items():
        if not isinstance(items, list) or not 1 <= len(items) <= 1000:
            raise ValueError(f"pool {name!r} needs 1 to 1000 candidate audio files")
        pools[name] = list(dict.fromkeys(audio_path(item) for item in items))
        if ref in pools[name]:
            raise ValueError(f"pool {name!r} contains the reference itself")
    cues = {}
    if not 1 <= len(data["cues"]) <= 100:
        raise ValueError("plan needs 1 to 100 cues")
    for cue in data["cues"]:
        if not isinstance(cue, dict) or not isinstance(cue.get("id"), str) or not cue["id"].strip() or cue["id"] in cues:
            raise ValueError("each cue needs a unique, non-empty id")
        label, pool = cue["id"], cue.get("pool")
        if not isinstance(pool, str) or pool not in pools:
            raise ValueError(f"{label}: pool must name a candidate list")
        start, stop = cue.get("from"), cue.get("to")
        at = cue.get("at", start)
        if not all(type(value) in (int, float) and math.isfinite(value) and value >= 0 for value in (start, stop, at)):
            raise ValueError(f"{label}: from, to and at must be nonnegative seconds")
        if not 0.02 <= stop - start <= 10:
            raise ValueError(f"{label}: from must come before to with a duration of 0.02 to 10 seconds")
        cues[label] = {"pool": pool, "from": start, "to": stop, "at": at}
    return ref, pools, cues


def launch(argv):
    parser, args = options(argv)
    try:
        plan_for(args.plan)
    except (OSError, ValueError) as e:
        parser.error(str(e))
    override = os.environ.get("EARSHOT_PYTHON")
    venv = Path.home() / ".local/share/earshot-venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    python = override or (str(venv) if venv.is_file() else sys.executable if importlib.util.find_spec("earshot") else None)
    if not python:
        print("Earshot Python is unavailable. Set EARSHOT_PYTHON to its installed environment's interpreter.", file=sys.stderr)
        return 1
    print(f"Matching reference cues locally, up to {args.seconds} seconds. Completed cues and Earshot's cache survive a retry.", file=sys.stderr, flush=True)
    try:
        return subprocess.run([python, "-I", "-u", str(Path(__file__).resolve()), *argv], timeout=args.seconds,
                              env={**os.environ, "HF_HUB_OFFLINE": "1", "PYTHONIOENCODING": "utf-8"}).returncode
    except subprocess.TimeoutExpired:
        print("match-ref timed out; rerun the same plan to continue from the saved cues.", file=sys.stderr)
        return 124
    except OSError as e:
        print(f"could not start Earshot Python: {e}", file=sys.stderr)
        return 1


def proposal(cue, ref, sound):
    offset = ref["peak_at"] - sound["peak_at"]
    trim = max(0, -offset)
    delay = max(0, offset)
    length = min(sound["duration"] - trim, cue["to"] - cue["from"] - delay)
    return {"at": round(cue["at"] + delay, 3), "start": round(trim, 3), "length": round(length, 3)}


def _replace_with_retry(src, dst, attempts=20, delay=0.05):
    for attempt in range(attempts):
        try:
            src.replace(dst)
            return
        except OSError as e:
            if isinstance(e, PermissionError) or getattr(e, "winerror", None) in (5, 32):
                if attempt + 1 < attempts:
                    time.sleep(delay)
                    continue
            raise


def save_report(path, report):
    temp = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, suffix=".tmp", delete=False) as file:
            temp = Path(file.name)
            json.dump(report, file, ensure_ascii=False, allow_nan=False, indent=2)
        _replace_with_retry(temp, path)
    finally:
        if temp is not None:
            try:
                temp.unlink(missing_ok=True)
            except OSError:
                pass


def run(plan):
    from earshot import api, audio, config, vocab

    ref, pools, cues = plan_for(plan)
    duration = audio.duration(ref)
    for label, cue in cues.items():
        if cue["to"] > duration + 0.001:
            raise ValueError(f"{label}: cue ends beyond the reference's {duration:g} seconds")
    paths = dict.fromkeys([ref, *(item for pool in pools.values() for item in pool)])
    inputs = [audio.file_id(file) for file in paths]
    model = (config.CLAP_MODEL, config.CLAP_REVISION, config.PRECISION)
    identity = hashlib.sha256(json.dumps([2, model, inputs, pools, list(cues.items())], sort_keys=True).encode()).hexdigest()
    folder = Path("renders") / f"match-ref-{identity[:20]}"
    folder.mkdir(parents=True, exist_ok=True)
    out = folder / "matches.json"
    if out.is_file():
        print(out.as_posix())
        return
    report = {"schemaVersion": 1, "reference": ref, "cues": {}}
    print(f"Evidence directory: {folder.as_posix()}", file=sys.stderr, flush=True)
    vectors, measured = {}, {}
    for position, (label, cue) in enumerate(cues.items(), 1):
        checkpoint = folder / f"cue-{position:03}.json"
        if checkpoint.is_file():
            report["cues"][label] = json.loads(checkpoint.read_text(encoding="utf-8"))
            continue
        start, stop = cue["from"], cue["to"]
        ref_level = api.measure(ref, start=start, end=stop, light=True)
        if ref_level.get("digital_silence_frac", 1) >= 1:
            raise ValueError(f"{label}: reference cue is silent or too short to measure")
        pool = pools[cue["pool"]]
        missing = [file for file in pool if file not in vectors]
        for index in range(0, len(missing), 24):
            batch = missing[index:index + 24]
            vectors.update(zip(batch, vocab.embed_files(batch)))
            print(f"{cue['pool']}: {min(index + len(batch), len(missing))}/{len(missing)} candidates ready", file=sys.stderr, flush=True)
        target = vocab.embed_file(ref, start=start, end=stop)
        ranking = sorted(((float(vectors[file] @ target), file) for file in pool), key=lambda x: (-x[0], x[1]))
        picks = []
        for score, file in ranking:
            if file not in measured:
                measured[file] = api.measure(file, light=True)
            sound = measured[file]
            if sound.get("digital_silence_frac", 1) >= 1:
                continue
            timing = proposal(cue, ref_level, sound)
            if timing["length"] < 0.01:
                continue
            first = timing["start"]
            last = round(first + timing["length"], 3)
            if first > 0 or last < sound["duration"]:
                sound = api.measure(file, start=first, end=last, light=True)
                if sound.get("digital_silence_frac", 1) >= 1:
                    continue
            gain = round(ref_level["true_peak_dbtp"] - sound["true_peak_dbtp"], 1)
            picks.append({"file": file, "similarity": round(score, 4), "suggested": {**timing, "gain": gain}})
            if len(picks) == 5:
                break
        match = {**cue, "referencePeakAt": ref_level["peak_at"], "referencePeakDbtp": ref_level["true_peak_dbtp"], "candidates": picks}
        save_report(checkpoint, match)
        report["cues"][label] = match
    save_report(out, report)
    print(out.as_posix())


if __name__ == "__main__":
    _, args = options(sys.argv[1:])
    try:
        run(args.plan)
    except (ImportError, OSError, ValueError, RuntimeError, subprocess.SubprocessError) as e:
        print(f"match-ref failed: {e}", file=sys.stderr)
        raise SystemExit(1)
