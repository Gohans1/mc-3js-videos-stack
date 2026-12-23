import argparse
import json
import math
import os
import re
import subprocess
import sys
import uuid
import wave
from pathlib import Path

import numpy as np

from fs_utils import replace_with_retry, write_json_atomic

HELP = """Shortens the pauses between the words of a narration take without touching its speed or pitch (no chipmunk voice).
In every gap between two aligned words, the quiet run is cut down to --keep seconds and spliced with a short crossfade;
words, loud breaths and the stops inside a word stay as they were. The creator's hand-cut Shorts keep pauses of 0.05 to
0.09 s, so 0.05 is the default. --hold <word>=<sec> keeps a longer beat after every <word> (case and punctuation ignored),
--hold <word>#<n>=<sec> only after its n-th time.
  bun run voice:tighten <take> <out.wav> [--keep 0.05] [--hold crime=0.15] [--hold list#1=0.1] [--lead 0.08] [--tail 0.25]
e.g. bun run voice:tighten voice/raw/vo.mp3 voice/takes/vo.wav
To stitch the best parts of several takes, give ranges of word numbers from their words.json (first word is 0, both ends
included): each is cut at the quietest point of the pause beside it, joined to <out.stem>.joined.wav, then tightened.
e.g. bun run voice:tighten voice/raw/c.mp3:0-12 voice/raw/a.mp3:13-107 voice/takes/vo.wav
The take needs its word timings beside it (<take>.words.json: bun run voice:align writes them for voice/takes; for a
file elsewhere align it there first). Writes <out.wav> (48 kHz mono) and <out.wav>.words.json with every word moved by
the cuts before it, so the tightened take needs no second alignment. The input is never overwritten.
Leading/trailing silence longer than --lead / --tail is trimmed to those thresholds (pass 0 to disable).
next: put {"id": "<out.stem>"} in src/edit.json takes, then bun run voice:assemble: its next: line says how this film's
picture follows the new take."""

SR = 48000
MIN_GAP = 0.08
REACH = 0.04
XFADE = 0.01
FRAME = 0.005
RANGE = re.compile(r"^(.+):(\d+)-(\d+)$")


def stop(message):
    print(message, file=sys.stderr)
    sys.exit(2)


def _ffmpeg_timeout():
    raw = os.environ.get("VOICE_FFMPEG_TIMEOUT_S", "").strip()
    if raw:
        try:
            value = float(raw)
            if math.isfinite(value) and value > 0:
                return value
        except ValueError:
            pass
    return 120.0


def load(path):
    try:
        done = subprocess.run(
            ["ffmpeg", "-nostdin", "-v", "error", "-i", str(path), "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"],
            capture_output=True,
            timeout=_ffmpeg_timeout(),
        )
    except subprocess.TimeoutExpired as exc:
        stop(f"ffmpeg timed out reading {path} after {exc.timeout}s")
    if done.returncode:
        stop(f"ffmpeg could not read {path}: {done.stderr.decode(errors='replace').strip()}")
    return np.frombuffer(done.stdout, np.float32).copy()


def quiet_run(db, a, b, quiet):
    best, start = (0, 0), None
    for i in range(a, b + 1):
        if i < b and db[i] < quiet:
            start = i if start is None else start
        elif start is not None:
            if i - start > best[1] - best[0]:
                best = (start, i)
            start = None
    return best


def plain(word):
    return "".join(ch for ch in word.lower() if ch.isalnum() or ch == "'")


def find_cuts(x, words, keep, quiet, lead=0.08, tail=0.25, hold=None):
    hold = hold or {}
    hop = int(FRAME * SR)
    if len(x) < hop:
        return []
    dur = len(x) / SR
    rms = np.array([np.sqrt((x[i : i + hop] ** 2).mean()) for i in range(0, len(x) - hop, hop)])
    db = 20 * np.log10(rms + 1e-9)
    db -= db.max()
    cuts = []
    prev_c1 = None

    if words and lead > 0:
        b = min(len(db), int((words[0]["s"] + REACH) / FRAME))
        q0, q1 = quiet_run(db, 0, b, quiet)
        if (q1 - q0) * FRAME > lead + XFADE:
            c0 = 0.0 if q0 * FRAME < XFADE else q0 * FRAME
            c1 = min(q1 * FRAME - lead, dur - XFADE)
            if c1 - c0 > XFADE:
                cuts.append((c0, c1, "<start>", words[0]["w"]))
                prev_c1 = c1

    for i, (w, nxt) in enumerate(zip(words, words[1:])):
        if nxt["s"] - w["e"] < MIN_GAP:
            continue
        a = max(0, int((w["e"] - REACH) / FRAME))
        if prev_c1 is not None:
            a = max(a, int((prev_c1 + XFADE) / FRAME))
        b = min(len(db), int((nxt["s"] + REACH) / FRAME))
        if a >= b:
            continue
        q0, q1 = quiet_run(db, a, b, quiet)
        gap = hold.get(i, keep)
        if (q1 - q0) * FRAME > gap + 2 * XFADE:
            c0 = max(q0 * FRAME + gap / 2, XFADE, (prev_c1 + XFADE) if prev_c1 is not None else 0.0)
            c1 = min(q1 * FRAME - gap / 2, dur - XFADE)
            if c1 - c0 > XFADE:
                cuts.append((c0, c1, w["w"], nxt["w"]))
                prev_c1 = c1

    if words and tail > 0:
        a = max(0, int((words[-1]["e"] - REACH) / FRAME))
        if prev_c1 is not None:
            a = max(a, int((prev_c1 + XFADE) / FRAME))
        if a < len(db):
            q0, q1 = quiet_run(db, a, len(db), quiet)
            if (q1 - q0) * FRAME > tail + XFADE:
                c0 = max(q0 * FRAME + tail, XFADE, (prev_c1 + XFADE) if prev_c1 is not None else 0.0)
                c1 = dur if q1 == len(db) else min(q1 * FRAME, dur - XFADE)
                if c1 - c0 > XFADE:
                    cuts.append((c0, c1, words[-1]["w"], "<end>"))

    return cuts


def _fade_ramp(n):
    return (np.sin(np.linspace(0, np.pi / 2, n, dtype=np.float32)) ** 2).astype(np.float32)


def splice(x, cuts):
    if not cuts:
        return x
    fade = int(XFADE * SR)
    pieces, last = [], 0
    for c0, c1, *_ in cuts:
        end = max(last, min(len(x), int(c0 * SR) + (0 if c0 == 0 else fade // 2)))
        pieces.append(x[last:end])
        last = max(0, min(len(x), int(c1 * SR) - (0 if c1 >= len(x) / SR else fade // 2)))
    pieces.append(x[last:])
    total_len = len(pieces[0])
    overlaps = []
    for p in pieces[1:]:
        n = min(fade, total_len, len(p))
        overlaps.append(n)
        total_len += len(p) - n
    out = np.empty(total_len, dtype=np.float32)
    pos = len(pieces[0])
    out[:pos] = pieces[0]
    full_ramp = _fade_ramp(fade) if fade > 0 else None
    for p, n in zip(pieces[1:], overlaps):
        if n > 0:
            ramp = full_ramp if n == fade else _fade_ramp(n)
            out[pos - n : pos] = out[pos - n : pos] * ramp[::-1] + p[:n] * ramp
            rest = len(p) - n
            out[pos : pos + rest] = p[n:]
            pos += rest
        else:
            out[pos : pos + len(p)] = p
            pos += len(p)
    if cuts[0][0] == 0 and len(out) > 0:
        n = min(fade, len(out))
        ramp = full_ramp if n == fade else _fade_ramp(n)
        out[:n] *= ramp
    if cuts[-1][1] >= len(x) / SR and len(out) > 0:
        n = min(fade, len(out))
        ramp = full_ramp if n == fade else _fade_ramp(n)
        out[-n:] *= ramp[::-1]
    return out


def write_take(path, y, sheet):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_wav = path.with_name(f".{path.name}.{os.getpid()}.{uuid.uuid4().hex[:8]}.part")
    try:
        with wave.open(str(tmp_wav), "wb") as f:
            f.setnchannels(1)
            f.setsampwidth(2)
            f.setframerate(SR)
            f.writeframes((np.clip(y, -1, 1) * 32767).astype("<i2").tobytes())
        replace_with_retry(tmp_wav, path)
    except Exception:
        tmp_wav.unlink(missing_ok=True)
        raise
    write_json_atomic(Path(f"{path}.words.json"), sheet, indent=None)


def trough(x, a, b):
    """The middle of the quietest 10 ms between seconds a and b."""
    win = int(XFADE * SR)
    starts = range(int(a * SR), int(b * SR) - win, win // 2)
    if not starts:
        return (a + b) / 2
    return (min(starts, key=lambda s: float((x[s : s + win] ** 2).mean())) + win // 2) / SR


def join_ranges(specs, out):
    """Word ranges of several takes end to end, written beside out; returns that file."""
    joined = out.with_name(f"{out.stem}.joined.wav")
    pieces, words, t0 = [], [], 0.0
    ramp = _fade_ramp(int(XFADE * SR))
    for index, spec in enumerate(specs):
        ranged = RANGE.match(spec)
        src = Path(ranged[1] if ranged else spec)
        if not src.is_file():
            stop(f"no take {src}")
        if src.resolve() in (out.resolve(), joined.resolve()):
            stop(f"{src} is also written by this run: name another output so the original is kept")
        timings = Path(f"{src}.words.json")
        if not timings.is_file():
            stop(f"no word timings {timings}: bun run voice:align {src.as_posix()} writes them")
        sheet = json.loads(timings.read_text(encoding="utf-8-sig"))
        take = sheet["words"] if isinstance(sheet, dict) else sheet
        i, j = (int(ranged[2]), int(ranged[3])) if ranged else (0, len(take) - 1)
        if not 0 <= i <= j < len(take):
            stop(f"{spec}: {timings.name} has words 0-{len(take) - 1}, give <first>-<last> inside them")
        x = load(src)
        start = 0.0 if i == 0 else trough(x, take[i - 1]["e"], take[i]["s"])
        end = len(x) / SR if j == len(take) - 1 else trough(x, take[j]["e"], take[j + 1]["s"])
        piece = x[int(start * SR) : int(end * SR)].copy()
        n = min(len(ramp), len(piece))
        if pieces:
            piece[:n] *= ramp[:n]
        if index < len(specs) - 1:
            piece[len(piece) - n :] *= ramp[:n][::-1]
        words += [{**w, "s": round(w["s"] - start + t0, 3), "e": round(w["e"] - start + t0, 3)} for w in take[i : j + 1]]
        pieces.append(piece)
        t0 += len(piece) / SR
    y = np.concatenate(pieces)
    write_take(joined, y, {"text": " ".join(w["w"] for w in words), "dur": round(len(y) / SR, 2), "words": words})
    print(f"joined {len(specs)} pieces into {joined}")
    return joined


def moved_words(words, cuts):
    def at(t):
        return round(t - sum(min(max(t - c0, 0), c1 - c0) for c0, c1, *_ in cuts), 3)

    starts = [at(w["s"]) for w in words]
    out = []
    for i, w in enumerate(words):
        start = starts[i]
        end = max(start, at(w["e"]))
        next_start = starts[i + 1] if i + 1 < len(starts) else None
        if end <= start and w["e"] > w["s"]:
            cap = start + (w["e"] - w["s"])
            end = round(min(cap, next_start) if next_start is not None else cap, 3)
        if next_start is not None:
            end = min(end, next_start)
        out.append({**w, "s": start, "e": max(start, end)})
    return out


def main():
    parser = argparse.ArgumentParser(
        prog="bun run voice:tighten", description=HELP, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("take", nargs="+", help="a take, or <take>:<first word>-<last word> ranges to stitch in order")
    parser.add_argument("out")
    parser.add_argument("--keep", type=float, default=0.05, help="seconds of pause left in each gap (default 0.05)")
    parser.add_argument(
        "--hold",
        action="append",
        default=[],
        metavar="WORD=SEC",
        help="keep SEC seconds of pause after every WORD instead of --keep (repeatable)",
    )
    parser.add_argument("--lead", type=float, default=0.08, help="seconds of silence kept before the first word; <= 0 disables (default 0.08)")
    parser.add_argument("--tail", type=float, default=0.25, help="seconds of silence kept after the last word; <= 0 disables (default 0.25)")
    parser.add_argument(
        "--quiet", type=float, default=-32.0, help="dB under the take's loudest moment that counts as pause (default -32)"
    )
    args = parser.parse_intermixed_args()
    out = Path(args.out)
    if not 0 < args.keep <= 1:
        stop("--keep is the pause left in each gap, in seconds: more than 0 and at most 1")
    stitching = len(args.take) > 1 or RANGE.match(args.take[0])
    src = join_ranges(args.take, out) if stitching else Path(args.take[0])
    if not src.is_file():
        stop(f"no take {src}")
    if src.resolve() == out.resolve():
        stop(f"{out} is the input: write the tightened take to another file so the original is kept")
    timings = Path(f"{src}.words.json")
    if not timings.is_file():
        stop(f"no word timings {timings}: bun run voice:align {src.as_posix()} writes them")
    sheet = json.loads(timings.read_text(encoding="utf-8-sig"))
    words = sheet["words"] if isinstance(sheet, dict) else sheet
    hold = {}
    for item in args.hold:
        word, _, sec = item.partition("=")
        word, _, nth = word.partition("#")
        try:
            pause, n = float(sec), int(nth) if nth else None
        except ValueError:
            stop(f"--hold {item}: write it as <word>=<seconds> or <word>#<n>=<seconds>, e.g. --hold crime=0.15")
        if not 0 < pause <= 1:
            stop(f"--hold {item}: the pause is in seconds, more than 0 and at most 1")
        said = [i for i, w in enumerate(words[:-1]) if plain(w["w"]) == plain(word)]
        if n is not None:
            said = said[n - 1 : n] if n >= 1 else []
        if not said:
            stop(f"--hold {item}: {timings.name} has no such word with a pause after it")
        hold.update({i: pause for i in said})
    x = load(src)
    cuts = find_cuts(x, words, args.keep, args.quiet, args.lead, args.tail, hold)
    y = splice(x, cuts)
    tightened = moved_words(words, cuts)
    write_take(out, y, {**sheet, "dur": round(len(y) / SR, 2), "words": tightened} if isinstance(sheet, dict) else tightened)
    taken = sum(c1 - c0 for c0, c1, *_ in cuts)
    print(
        f"wrote {out} and {out}.words.json: {len(x) / SR:.2f} s -> {len(y) / SR:.2f} s, "
        f"{len(cuts)} pauses cut to {args.keep} s ({taken:.2f} s taken out), speed and pitch untouched"
    )
    for c0, c1, a, b in cuts:
        print(f"  {a} | {b}  -{c1 - c0:.2f} s")
    print(f'next: put {{"id": "{out.stem}"}} in src/edit.json takes, then bun run voice:assemble: its next: line says how the picture follows')


if __name__ == "__main__":
    main()
