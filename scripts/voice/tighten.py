import argparse
import json
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np

HELP = """Shortens the pauses between the words of a narration take without touching its speed or pitch (no chipmunk voice).
In every gap between two aligned words, the quiet run is cut down to --keep seconds and spliced with a short crossfade;
words, loud breaths and the stops inside a word stay as they were. The creator's hand-cut Shorts keep pauses of 0.05 to
0.09 s, so 0.05 is the default.
  bun run voice:tighten <take> <out.wav> [--keep 0.05] [--lead 0.08] [--tail 0.25] [--quiet -32]
e.g. bun run voice:tighten voice/raw/vo.mp3 voice/takes/vo.wav
The take needs its word timings beside it (<take>.words.json: bun run voice:align writes them for voice/takes; for a
file elsewhere align it there first). Writes <out.wav> (48 kHz mono) and <out.wav>.words.json with every word moved by
the cuts before it, so the tightened take needs no second alignment. The input is never overwritten.
Leading/trailing silence longer than --lead / --tail is trimmed to those thresholds (pass 0 to disable).
next: put {"id": "<out.stem>"} in src/edit.json takes, bun run voice:assemble, then bun run beats voice <out.wav>.words.json"""

SR = 48000
MIN_GAP = 0.08
REACH = 0.04
XFADE = 0.01
FRAME = 0.005


def stop(message):
    print(message, file=sys.stderr)
    sys.exit(2)


def load(path):
    done = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(path), "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"],
        capture_output=True,
    )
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


def find_cuts(x, words, keep, quiet, lead=0.08, tail=0.25):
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

    for w, nxt in zip(words, words[1:]):
        if nxt["s"] - w["e"] < MIN_GAP:
            continue
        a = max(0, int((w["e"] - REACH) / FRAME))
        if prev_c1 is not None:
            a = max(a, int((prev_c1 + XFADE) / FRAME))
        b = min(len(db), int((nxt["s"] + REACH) / FRAME))
        if a >= b:
            continue
        q0, q1 = quiet_run(db, a, b, quiet)
        if (q1 - q0) * FRAME > keep + 2 * XFADE:
            c0 = max(q0 * FRAME + keep / 2, XFADE, (prev_c1 + XFADE) if prev_c1 is not None else 0.0)
            c1 = min(q1 * FRAME - keep / 2, dur - XFADE)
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
    y = pieces[0]
    for p in pieces[1:]:
        n = min(fade, len(y), len(p))
        if n > 0:
            ramp = np.sin(np.linspace(0, np.pi / 2, n)) ** 2
            y = np.concatenate([y[:-n], y[-n:] * ramp[::-1] + p[:n] * ramp, p[n:]])
        else:
            y = np.concatenate([y, p])
    if cuts[0][0] == 0 and len(y) > 0:
        n = min(fade, len(y))
        ramp = np.sin(np.linspace(0, np.pi / 2, n)) ** 2
        y[:n] = y[:n] * ramp
    if cuts[-1][1] >= len(x) / SR and len(y) > 0:
        n = min(fade, len(y))
        ramp = np.sin(np.linspace(0, np.pi / 2, n)) ** 2
        y[-n:] = y[-n:] * ramp[::-1]
    return y


def moved_words(words, cuts):
    def at(t):
        return round(t - sum(min(max(t - c0, 0), c1 - c0) for c0, c1, *_ in cuts), 3)

    out = []
    for w in words:
        start = at(w["s"])
        out.append({**w, "s": start, "e": round(start + (w["e"] - w["s"]), 3)})
    return out


def main():
    parser = argparse.ArgumentParser(
        prog="bun run voice:tighten", description=HELP, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("take")
    parser.add_argument("out")
    parser.add_argument("--keep", type=float, default=0.05, help="seconds of pause left in each gap (default 0.05)")
    parser.add_argument("--lead", type=float, default=0.08, help="seconds of silence kept before the first word; <= 0 disables (default 0.08)")
    parser.add_argument("--tail", type=float, default=0.25, help="seconds of silence kept after the last word; <= 0 disables (default 0.25)")
    parser.add_argument(
        "--quiet", type=float, default=-32.0, help="dB under the take's loudest moment that counts as pause (default -32)"
    )
    args = parser.parse_args()
    src, out = Path(args.take), Path(args.out)
    if not src.is_file():
        stop(f"no take {src}")
    if src.resolve() == out.resolve():
        stop(f"{out} is the input: write the tightened take to another file so the original is kept")
    if not 0 < args.keep <= 1:
        stop("--keep is the pause left in each gap, in seconds: more than 0 and at most 1")
    timings = Path(f"{src}.words.json")
    if not timings.is_file():
        stop(f"no word timings {timings}: bun run voice:align {src.as_posix()} writes them")
    sheet = json.loads(timings.read_text(encoding="utf8"))
    words = sheet["words"] if isinstance(sheet, dict) else sheet
    x = load(src)
    cuts = find_cuts(x, words, args.keep, args.quiet, args.lead, args.tail)
    y = splice(x, cuts)
    out.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(out), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(SR)
        f.writeframes((np.clip(y, -1, 1) * 32767).astype("<i2").tobytes())
    tightened = moved_words(words, cuts)
    Path(f"{out}.words.json").write_text(
        json.dumps({**sheet, "dur": round(len(y) / SR, 2), "words": tightened} if isinstance(sheet, dict) else tightened),
        encoding="utf8",
    )
    taken = sum(c1 - c0 for c0, c1, *_ in cuts)
    print(
        f"wrote {out} and {out}.words.json: {len(x) / SR:.2f} s -> {len(y) / SR:.2f} s, "
        f"{len(cuts)} pauses cut to {args.keep} s ({taken:.2f} s taken out), speed and pitch untouched"
    )
    for c0, c1, a, b in cuts:
        print(f"  {a} | {b}  -{c1 - c0:.2f} s")
    print(f'next: put {{"id": "{out.stem}"}} in src/edit.json takes, bun run voice:assemble, then bun run beats voice {out}.words.json')


if __name__ == "__main__":
    main()
