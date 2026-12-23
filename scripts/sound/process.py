import argparse
import bisect
from importlib.metadata import version
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

if str(Path(__file__).resolve().parents[1]) not in sys.path:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import spawn  # noqa: E402

SETTINGS = ("dialogue", "duration", "start", "rate", "pitch", "changePitch", "voiceFilter", "voiceStrength", "reverse", "loop", "timeline")


def shaping(settings):
    """render() sees these settings and no other, so they and made_with() name a processed clip in full."""
    return {k: settings[k] for k in SETTINGS if k in settings}


def made_with(settings):
    """The tools besides this code and ffmpeg whose version changes what these settings make."""
    tools = {}
    if settings.get("rate") not in (None, 1) or settings.get("pitch") or settings.get("timeline"):
        try:
            found = Path(rubberband())
            tools["rubberband"] = [str(found), found.stat().st_size, found.stat().st_mtime_ns]
        except (RuntimeError, OSError):
            tools["rubberband"] = None
    if settings.get("loop"):
        tools["numpy"] = version("numpy")
    return tools


def _replace_with_retry(src: Path, dst: Path, attempts: int = 25, delay: float = 0.15):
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


def filters(settings):
    if "duration" not in settings or settings["duration"] is None:
        raise ValueError("Missing required duration in audio process settings")
    rate = settings.get("rate")
    rate = 1 if rate is None else float(rate)
    if not math.isfinite(rate) or rate <= 0:
        raise ValueError(f"Invalid playback rate: {rate!r}")
    duration, start = float(settings["duration"]), float(settings.get("start") or 0)
    if not math.isfinite(duration) or duration < 0 or not math.isfinite(start) or start < 0:
        raise ValueError(f"Invalid trim bounds: start={start!r}, duration={duration!r}")
    chain = ["aformat=sample_fmts=flt:sample_rates=48000:channel_layouts=stereo"]
    if settings.get("dialogue"):
        # Process before trimming so a split retains the original compressor envelope and limiter delay.
        chain += ["acompressor=threshold=0.03:ratio=4:attack=1:release=150:makeup=3", "alimiter=limit=0.35:level=false"]
    chain += [f"atrim=start={start}:duration={duration * rate}", "asetpts=PTS-STARTPTS"]
    if settings.get("reverse"):
        chain.append("areverse")
    return chain


def loop_xfade(source, output, seconds):
    """The file looped to `seconds` the way app/sound/loop.ts plays it: passes a period apart, each crossfading into the
    next with equal power (cos out, sin in) over 1.5 s or a quarter of a short file. Returns False when the file
    alone covers it: a bed that ends inside its file never loops."""
    import numpy as np

    probe = spawn.run(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=channels,sample_rate",
                       "-of", "json", str(source)], check=True, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60)
    streams = json.loads(probe.stdout).get("streams") or []
    if not streams:
        raise RuntimeError(f"No audio stream found in {source}")
    stream = streams[0]
    ch, sr = int(stream["channels"]), int(stream["sample_rate"])
    raw = spawn.run(["ffmpeg", "-nostdin", "-xerror", "-v", "error", "-i", str(source), "-f", "f32le", "-acodec", "pcm_f32le", "-"],
                    stdin=subprocess.DEVNULL, check=True, capture_output=True, timeout=120).stdout
    x = np.frombuffer(raw, dtype=np.float32).reshape(-1, ch)
    d, need = len(x), math.ceil(seconds * sr)
    if need <= d:
        return False
    if d == 0:
        spawn.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", f"anullsrc=r={sr}:cl={'mono' if ch == 1 else 'stereo'}",
                   "-af", f"atrim=end_sample={need}", "-c:a", "pcm_f32le", str(output)], stdin=subprocess.DEVNULL, check=True, timeout=120)
        return True
    xf = min(round(1.5 * sr), d // 4)
    p = d - xf
    need += 1
    ramp = np.arange(xf) / xf if xf > 0 else np.empty(0, dtype=np.float64)
    out = np.zeros((need, ch), dtype=np.float64)
    for k in range(need // p + 1):
        w = np.ones(d)
        if xf > 0:
            if k > 0:
                w[:xf] *= np.sin(np.pi / 2 * ramp)
            w[p:] *= np.cos(np.pi / 2 * ramp)
        at = k * p
        n = min(d, need - at)
        if n > 0:
            out[at:at + n] += x[:n] * w[:n, None]
    spawn.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(sr), "-ac", str(ch), "-i", "-", "-c:a", "pcm_f32le",
               str(output)], input=out.astype(np.float32).tobytes(), check=True, timeout=120)
    return True


def rubberband():
    explicit = os.environ.get("RUBBERBAND", "").strip()
    if explicit:
        if not Path(explicit).is_file():
            raise RuntimeError("Install the Rubber Band command-line tool or set RUBBERBAND to its executable path")
        return explicit
    exe_name = "rubberband.exe" if os.name == "nt" else "rubberband"
    repo_root = Path(__file__).resolve().parents[2]
    vault_env = os.environ.get("MC_VAULT_ROOT", "").strip()
    vault_root = (repo_root / vault_env).resolve() if vault_env else repo_root / "vault"
    tools_dir = Path.home() / ".local/share/live-studio/tools"
    candidates = [
        shutil.which("rubberband"),
        str(vault_root / "tools" / "rubberband" / exe_name),
        *(str(p) for p in sorted((vault_root / "tools").glob(f"rubberband-*/{exe_name}"), reverse=True)),
        *(str(p) for p in sorted((vault_root / "tools").glob(f"rubberband-*/bin/{exe_name}"), reverse=True)),
        str(tools_dir / "rubberband" / exe_name),
        *(str(p) for p in sorted(tools_dir.glob(f"rubberband-*/{exe_name}"), reverse=True)),
        *(str(p) for p in sorted(tools_dir.glob(f"rubberband-*/bin/{exe_name}"), reverse=True)),
    ]
    for candidate in candidates:
        if candidate and Path(candidate).is_file():
            return str(candidate)
    raise RuntimeError("Install the Rubber Band command-line tool or set RUBBERBAND to its executable path")


def stretch_with(executable, *args):
    done = spawn.run([executable, *args], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120)
    if done.returncode:
        raise RuntimeError(f"rubberband failed: {(done.stderr or done.stdout).strip()}")


def voice_filters(preset):
    if preset == "telephone":
        return "highpass=f=300,lowpass=f=3400"
    if preset == "walkieTalkie":
        return "highpass=f=400,lowpass=f=3000,volume=32,asoftclip=type=tanh:output=0.08:oversample=4,lowpass=f=3500"
    if preset == "megaphone":
        return "highpass=f=300,equalizer=f=1500:t=q:w=1:g=6,volume=24,asoftclip=type=tanh:output=0.1:oversample=4,lowpass=f=4500"
    if preset != "none":
        raise ValueError(f"Unknown voice filter: {preset}")
    return None


def retime_timeline(source, output, timeline, folder, final_codec="pcm_f32le"):
    rate = 48000
    plays = [s for s in timeline if s["kind"] == "play" and not s.get("blank") and s["sourceTo"] > s["sourceFrom"] and s["to"] > s["from"]]
    total = round(timeline[-1]["to"] * rate) if timeline else 0
    if not plays or total <= 0:
        spawn.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-af", f"atrim=end_sample={max(0, total)}", "-c:a", final_codec, str(output)], stdin=subprocess.DEVNULL, check=True, timeout=120)
        return
    cut, stretched, mapping = (Path(folder) / n for n in ("sequence-cut.wav", "sequence-timed.wav", "sequence-map.txt"))
    ranges = []
    for s in plays:
        a, b = round(s["sourceFrom"] * rate), round(s["sourceTo"] * rate)
        if b <= a:
            continue
        if ranges and ranges[-1][1] == a:
            ranges[-1][1] = b
        else:
            ranges.append([a, b])
    if not ranges:
        spawn.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-af", f"atrim=end_sample={total}", "-c:a", final_codec, str(output)], stdin=subprocess.DEVNULL, check=True, timeout=120)
        return
    graph = [f"[0:a]apad=whole_len={max(b for _, b in ranges)},asplit={len(ranges)}" + "".join(f"[in{i}]" for i in range(len(ranges)))]
    for i, (a, b) in enumerate(ranges):
        graph.append(f"[in{i}]atrim=start_sample={a}:end_sample={b},asetpts=PTS-STARTPTS[part{i}]")
    points, input_at, output_at = {0: 0}, 0, 0
    for s in plays:
        a, b = round(s["sourceFrom"] * rate), round(s["sourceTo"] * rate)
        if b <= a:
            continue
        length = max(0, round(s["to"] * rate) - round(s["from"] * rate))
        span = s["sourceTo"] - s["sourceFrom"]
        slope = (s["rate1"] - s["rate0"]) / span
        def elapsed(x):
            return x / s["rate0"] if abs(slope) < 1e-10 else math.log1p(slope * x / s["rate0"]) / slope
        total_elapsed = elapsed(span)
        steps = 1 if s["rate0"] == s["rate1"] else max(1, math.ceil(span * 30))
        for j in range(steps + 1):
            u = j / steps
            frac = u if total_elapsed <= 0 else elapsed(span * u) / total_elapsed
            points[input_at + round((b - a) * u)] = output_at + round(length * frac)
        input_at += b - a
        output_at += length
    graph.append("".join(f"[part{i}]" for i in range(len(ranges))) + f"concat=n={len(ranges)}:v=0:a=1[cut]")
    spawn.run(["ffmpeg", "-nostdin", "-xerror", "-v", "error", "-y", "-i", str(source), "-filter_complex", ";".join(graph), "-map", "[cut]", "-c:a", "pcm_f32le", str(cut)], stdin=subprocess.DEVNULL, check=True, timeout=120)
    if output_at > 0 and input_at > 0 and any(a != b for a, b in points.items()):
        # R3 4.0.0 divides by zero for a 0 -> 0 entry (upstream issue #124); endpoints are defined by -D.
        # Its updateRatioFromMap advances one pending key per process block; sub-block keys accumulate audible timing drift.
        frames = sorted(points)
        sampled = []
        for a in range(rate // 30, input_at, rate // 30):
            i = bisect.bisect_right(frames, a) - 1
            left, right = frames[i:i + 2]
            b = round(points[left] + (points[right] - points[left]) * (a - left) / (right - left))
            sampled.append(f"{a} {b}\n")
        if sampled:
            mapping.write_text("".join(sampled), encoding="ascii")
            stretch_with(rubberband(), "-q", "-3", "--centre-focus", "-D", str(output_at / rate), "-M", str(mapping), str(cut), str(stretched))
        else:
            stretch_with(rubberband(), "-q", "-3", "--centre-focus", "-D", str(output_at / rate), str(cut), str(stretched))
    else:
        stretched = cut
    runs = []
    for s in timeline:
        length = max(0, round(s["to"] * rate) - round(s["from"] * rate))
        if length == 0:
            continue
        is_play = s["kind"] == "play" and not s.get("blank") and s["sourceTo"] > s["sourceFrom"]
        kind = "play" if is_play else "freeze"
        if runs and runs[-1][0] == kind:
            runs[-1][1] += length
        else:
            runs.append([kind, length])
    play_count = sum(kind == "play" for kind, _ in runs)
    if not runs or play_count == 0:
        spawn.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-af", f"atrim=end_sample={total}", "-c:a", final_codec, str(output)], stdin=subprocess.DEVNULL, check=True, timeout=120)
        return
    graph = [f"[0:a]apad=whole_len={output_at},asplit={play_count}" + "".join(f"[in{i}]" for i in range(play_count))]
    cursor, play_i = 0, 0
    for i, (kind, length) in enumerate(runs):
        if kind == "freeze":
            graph.append(f"anullsrc=r=48000:cl=stereo,atrim=end_sample={length},asetpts=PTS-STARTPTS[out{i}]")
        else:
            graph.append(f"[in{play_i}]atrim=start_sample={cursor}:end_sample={cursor + length},asetpts=PTS-STARTPTS[out{i}]")
            cursor += length
            play_i += 1
    graph.append("".join(f"[out{i}]" for i in range(len(runs))) + f"concat=n={len(runs)}:v=0:a=1,atrim=end_sample={total}[out]")
    spawn.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(stretched), "-filter_complex", ";".join(graph), "-map", "[out]", "-c:a", final_codec, str(output)], stdin=subprocess.DEVNULL, check=True, timeout=120)


def render(source, output, settings, bits=32):
    settings = shaping(settings)
    if bits not in (16, 32):
        raise ValueError(f"Unsupported output bit depth: {bits!r}")
    final_codec = "pcm_s16le" if bits == 16 else "pcm_f32le"
    raw_rate, raw_pitch = settings.get("rate"), settings.get("pitch")
    rate = 1 if raw_rate is None else float(raw_rate)
    pitch = 0 if raw_pitch is None else float(raw_pitch)
    if not math.isfinite(rate) or rate <= 0:
        raise ValueError(f"Invalid playback rate: {rate!r}")
    if not math.isfinite(pitch):
        raise ValueError(f"Invalid pitch: {pitch!r}")
    shift = 2 ** (pitch / 12) * (rate if settings.get("changePitch") else 1)
    stretch = rate != 1 or shift != 1
    executable = rubberband() if stretch else None
    voice = voice_filters(settings.get("voiceFilter") or "none")
    raw_strength = settings.get("voiceStrength")
    strength = (100 if raw_strength is None else float(raw_strength)) / 100
    effect = bool(voice and strength > 0)
    destination = Path(output)
    destination.parent.mkdir(parents=True, exist_ok=True)
    chain = filters(settings)
    with tempfile.TemporaryDirectory(prefix="studio-audio-process-") as folder:
        if settings.get("loop"):
            looped = Path(folder) / "looped.wav"
            if loop_xfade(source, looped, float(settings.get("start") or 0) + float(settings["duration"]) * rate):
                source = looped
        staged_output = Path(folder) / f"staged-output{destination.suffix or '.wav'}"
        has_timeline = bool(settings.get("timeline"))
        stage_target = Path(folder) / "source-processed.wav" if has_timeline else staged_output
        trimmed = Path(folder) / "trimmed.wav"
        needs_post_quantize = (not has_timeline) and (not effect) and stretch and bits == 16
        timed = Path(folder) / "timed.wav" if (effect or needs_post_quantize) else stage_target
        stage1_is_final = (not has_timeline) and (not effect) and (not stretch)
        stage1_codec = final_codec if stage1_is_final else "pcm_f32le"
        spawn.run(["ffmpeg", "-nostdin", "-xerror", "-v", "error", "-y", "-i", str(source), "-af", ",".join(chain), "-c:a", stage1_codec, str(trimmed if stretch else timed)], stdin=subprocess.DEVNULL, check=True, timeout=120)
        if stretch:
            stretch_with(executable, "-q", "-3", "--centre-focus", "-T", str(rate), "-f", str(shift), str(trimmed), str(timed))
        if needs_post_quantize:
            spawn.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(timed), "-c:a", final_codec, str(staged_output)], stdin=subprocess.DEVNULL, check=True, timeout=120)
        if effect:
            effect_codec = "pcm_f32le" if has_timeline else final_codec
            graph = f"[0:a]asplit[dry][wet];[wet]{voice}[fx];[dry][fx]amix=inputs=2:weights='{1-strength} {strength}':normalize=0[out]"
            spawn.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(timed), "-filter_complex", graph, "-map", "[out]", "-c:a", effect_codec, str(stage_target)], stdin=subprocess.DEVNULL, check=True, timeout=120)
        if has_timeline:
            retime_timeline(stage_target, staged_output, settings["timeline"], folder, final_codec=final_codec)
        tmp_dest = destination.with_name(f".{destination.name}.{os.getpid()}.tmp")
        try:
            shutil.copyfile(staged_output, tmp_dest)
            _replace_with_retry(tmp_dest, destination)
        finally:
            tmp_dest.unlink(missing_ok=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(usage="python process.py <source> <output> [--bits 16|32] < settings.json")
    parser.add_argument("source")
    parser.add_argument("output")
    parser.add_argument("--bits", type=int, choices=(16, 32), default=32)
    args = parser.parse_args()
    try:
        settings = json.load(sys.stdin)
    except json.JSONDecodeError as e:
        print(f"process.py: invalid JSON on stdin (line {e.lineno}, col {e.colno})", file=sys.stderr)
        raise SystemExit(2)
    if not isinstance(settings, dict):
        print("process.py: settings JSON must be an object", file=sys.stderr)
        raise SystemExit(2)
    if not Path(args.source).is_file():
        print(f"process.py: missing source file {args.source}", file=sys.stderr)
        raise SystemExit(1)
    try:
        render(args.source, args.output, settings, bits=args.bits)
    except (ValueError, RuntimeError, subprocess.CalledProcessError, subprocess.TimeoutExpired, OSError) as e:
        msg = (e.stderr or e.stdout or str(e)).strip().splitlines()[-1] if isinstance(e, subprocess.CalledProcessError) and (e.stderr or e.stdout) else str(e)
        print(f"process.py: {msg}", file=sys.stderr)
        raise SystemExit(1)
