"""Read text from local images or sampled video frames with CPU RapidOCR.

  bun run media ocr image.png
  bun run media ocr reference.mp4 --at 0:05,0:10
  bun run media ocr reference.mp4 --from 10 --to 30 --frames 12
  bun run media ocr image.png --language vi --config config.yaml
  bun run media ocr reference.mp4 --from 0 --to 60 --frames 120 --crop 0,0.7,1,0.2
  bun run media ocr reference.mp4 --captions --crop 0,0.7,1,0.17 --minutes 15
  bun run media ocr reference.mp4 --captions --crop 0,0.7,1,0.17 --resume <previous-run-dir> --minutes 15
  bun run media ocr reference.mp4 --captions --crop 0,0.7,1,0.17 --snap-fps 30 --text-out src/timeline/text.json --preset default

--at, --from and --to use input-file seconds, without film offsets or speed changes.
Default: 12 evenly spaced video frames; images have no timestamp. Source frames,
text boxes and model scores are retained in frames.jsonl and result.json.
Scores are model estimates, not verified correctness. No uploads or paid APIs.
First inference may download official model files; later runs use the kept cache.
--config preserves RapidOCR's native model/engine options; --language selects the
recognizer language route. Models/default routes follow RapidOCR 3.10.0.
--crop x,y,w,h (fractions of the picture) reads only that band, as a caption strip: a full 1080x1920
frame takes about 2.4 s, the band about 1 s. Text boxes stay in the whole picture's pixels.
Omit --to to scan to the exact probed duration. Studio draft MP4s carry a bottom metadata strip
(not auto-stripped): pass --crop 0,0,1,0.946 for 9:16 (720x1352) or 0,0,1,<picH/totalH> for other ratios.
--captions (with --crop) reads burnt-in captions: the band every 0.25 s (--frames sets how many), keeping the
caption's own line (a label on a prop or a watermark is left out). Similar reads join and change times are estimated.
--snap-fps <fps> snaps caption from/to boundaries to the nearest frame grid (e.g. 30) and drops zero-length spans.
--close-gap <sec> closes accidental 1-2 frame blank gaps between consecutive captions (default 0.07 with --snap-fps/--text-out; 0 to disable).
--text-out <path> writes a ready-to-use film text.json ({ preset, items }) directly from --captions (--preset defaults to default, punctuation stripped; only built-in subtitle presets are allowed).
For frame-accurate cues, verify the boundary on source frames with bun run sheet <video> frames <A-B/N>.
captions.json lists {from, to, text, score} in input-file seconds, rewritten after every
read ("complete": false and "readUntil" until the frames are read); a caption shown under 0.25 s can fall between
reads. About 2 s a read, some 13 minutes for a minute of video: pass --minutes 15 for each minute.
--dry-run validates and prints the plan without loading OCR or writing files.
--resume <run-dir> reuses saved sample and change-boundary reads with the same source, sampling and OCR settings.
Repeat the original input options and use the run folder printed by media ocr. The new run keeps its own evidence.
An older checkpoint without sampling metadata can resume an image or a caption scan with the default OCR config.
"""
import argparse
import difflib
import hashlib
import importlib.metadata
import json
import math
import os
import re
import shutil
import unicodedata
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fs_utils import write_text_atomic  # noqa: E402
from seconds import heard_second  # noqa: E402


def second(value):
    number = heard_second(value)
    if number is None or not math.isfinite(number):
        raise argparse.ArgumentTypeError("takes a finite file second, e.g. 1:05.250")
    return number


def crop_band(value):
    try:
        x, y, w, h = (float(v) for v in value.split(","))
    except ValueError:
        raise argparse.ArgumentTypeError("takes x,y,w,h fractions of the picture, e.g. 0,0.7,1,0.2") from None
    if not (0 <= x < 1 and 0 <= y < 1 and 0 < w <= 1 - x + 1e-9 and 0 < h <= 1 - y + 1e-9):
        raise argparse.ArgumentTypeError(f"{value} leaves the picture: x+w and y+h must stay within 1")
    return [x, y, w, h]


def crop_origin(source, crop):
    """The band's top-left in the picture as ffmpeg shows it: a rotated phone video's coded width and height swap."""
    probe = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                            "stream=width,height:stream_side_data=rotation", "-of", "json", str(source)],
                           capture_output=True, text=True, check=True, timeout=15)
    stream = json.loads(probe.stdout)["streams"][0]
    turn = next((float(d["rotation"]) for d in stream.get("side_data_list", []) if "rotation" in d), 0)
    width, height = (stream["height"], stream["width"]) if abs(turn) % 180 == 90 else (stream["width"], stream["height"])
    return [int(width * crop[0]), int(height * crop[1])]


def frame_times(start, end, count, pins, duration):
    end = duration if end is None else end
    if not 0 <= start < end <= duration:
        raise ValueError("range must be inside the input video and --to must be after --from")
    if pins:
        if any(not start <= t < end for t in pins):
            raise ValueError("--at times must be inside the source range, before its end")
        if len(set(pins)) > count:
            raise ValueError("more --at times than --frames; raise --frames")
        return sorted(set(pins))
    return [start + (end - start) * (i + 0.5) / count for i in range(count)]


def extract_single_frame(source, out_file, seek, image=False, band=()):
    cmd = ["ffmpeg", "-v", "error", "-nostdin", "-y", *([] if image else ["-ss", str(seek)]),
           "-i", str(source), *band, "-frames:v", "1", "-update", "1", out_file.name]
    try:
        subprocess.run(cmd, cwd=out_file.parent, check=True, timeout=90)
    except subprocess.TimeoutExpired:
        subprocess.run(cmd, cwd=out_file.parent, check=True, timeout=120)


def extract_span_frames(source, frames_dir, start, end, times, crop=None):
    """Extract all evenly spaced frames for a video span in one ffmpeg pass instead of spawning per frame."""
    if len(times) < 2 or end <= start:
        return {}
    fps = len(times) / (end - start)
    first = start + 0.5 / fps
    span = max(0.001, end - first)
    filters = ["setpts=PTS-STARTPTS"]
    if crop:
        filters.append("crop=w=trunc(iw*{2}):h=trunc(ih*{3}):x=trunc(iw*{0}):y=trunc(ih*{1})".format(*crop))
    filters.append(f"fps={fps:.12g}")
    timeout = max(120, min(600, int((end - start) * 4) + 60))
    for stale in frames_dir.glob("frame-*.png"):
        stale.unlink(missing_ok=True)
    subprocess.run(
        [
            "ffmpeg", "-v", "error", "-nostdin", "-y",
            "-ss", str(first), "-i", str(source), "-t", str(span),
            "-vf", ",".join(filters),
            "-frames:v", str(len(times)), "-start_number", "0", "frame-%04d.png",
        ],
        cwd=frames_dir,
        check=True,
        timeout=timeout,
    )
    extracted = {}
    for index in range(len(times)):
        candidate = frames_dir / f"frame-{index:04d}.png"
        if candidate.is_file() and candidate.stat().st_size > 0:
            extracted[index] = candidate
    return extracted


def band_changes(source, crop, start, end):
    """Each frame's second (input-file seconds) and the band's mean change from the frame before (0-255), by ffmpeg."""
    band = "crop=w=trunc(iw*{2}):h=trunc(ih*{3}):x=trunc(iw*{0}):y=trunc(ih*{1})".format(*crop)
    run = subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-ss", str(start), "-i", str(source), "-t", str(end - start),
                          "-vf", f"{band},scale=160:-2,format=gray,tblend=all_mode=difference,signalstats,"
                          "metadata=print:key=lavfi.signalstats.YAVG:file=-", "-f", "null", "-"],
                         capture_output=True, text=True, check=True, timeout=240)
    changes, at = [], None
    for line in run.stdout.splitlines():
        if "pts_time:" in line:
            at = round(start + float(line.split("pts_time:")[1].split()[0]), 3)
        elif "YAVG=" in line and at is not None:
            changes.append((at, float(line.split("=")[1])))
    return changes


def _height(box):
    return max(y for _, y in box["box"]) - min(y for _, y in box["box"])


def _middle(box):
    return sum(y for _, y in box["box"]) / 4


def text_lines(boxes):
    """A frame's boxes as lines top to bottom (middles within half the shorter box's height), each left to right."""
    lines = []
    for box in sorted(boxes, key=_middle):
        first = lines[-1][0] if lines else None
        if first and abs(_middle(box) - _middle(first)) < min(_height(box), _height(first)) / 2:
            lines[-1].append(box)
        else:
            lines.append([box])
    return [sorted(line, key=lambda b: min(x for x, _ in b["box"])) for line in lines]


def reading_order(boxes):
    """A frame's text as read: lines top to bottom, each left to right."""
    return [b for line in text_lines(boxes) for b in line]


def caption_row(reads):
    """The caption line's height and middle over the whole span: words the band shares with it (a label on a prop, a
    watermark) are shorter or sit off that line, and text in more than half the reads (a handle, a title) does not
    change like a caption, so it is not counted. None when nothing was read."""
    seen = [r for r in reads if r["text"]]
    times = {}
    for r in seen:
        for text in {b["text"] for b in r["text"]}:
            times[text] = times.get(text, 0) + 1
    boxes = [b for r in seen for b in r["text"] if times[b["text"]] * 2 <= len(seen)]
    boxes = boxes or [b for r in seen for b in r["text"]]
    if not boxes:
        return None
    heights = sorted(_height(b) for b in boxes)
    height = heights[len(heights) // 2]
    middles = sorted(_middle(b) for b in boxes if _height(b) >= 0.6 * height)
    return height, middles[len(middles) // 2]


def caption_block(boxes, row):
    """The caption's own words in one frame: the full-height line nearest the caption row, and lines stacked a line
    apart above or below it, centred or left-aligned with it. A word overlapping the caption's line from off it,
    shorter, or off its middle (a watermark, a label on a prop) is left out."""
    if not row:
        return []
    height, middle = row
    lines = text_lines([b for b in boxes if _height(b) >= 0.6 * height])
    tall = lambda line: max(_height(b) for b in line) >= 0.8 * height
    mid = lambda line: sum(_middle(b) for b in line) / len(line)
    left = lambda line: min(x for b in line for x, _ in b["box"])
    centre = lambda line: (left(line) + max(x for b in line for x, _ in b["box"])) / 2
    near = [line for line in lines if tall(line) and abs(mid(line) - middle) <= 0.75 * height]
    if not near:
        return []
    block = [min(near, key=lambda line: abs(mid(line) - middle))]
    for line in lines:
        gaps = [abs(mid(line) - mid(kept)) for kept in block]
        aligned = any(abs(centre(line) - centre(kept)) <= height or abs(left(line) - left(kept)) <= height
                      for kept in block)
        if line not in block and tall(line) and aligned and 0.8 * height <= min(gaps) <= 1.6 * height:
            block.append(line)
    return reading_order([b for line in block for b in line])


SURE = 0.8
ALIKE = 0.9


def _likeness(a, b):
    # OCR glues stray letters onto a caption ("that t made", "to makey e your"): one-letter words are left out of it
    a, b = (" ".join(w for w in x.lower().split() if len(w) > 1) or x.lower() for x in (a, b))
    return 1.0 if a == b else difflib.SequenceMatcher(None, a, b).ratio()


def _strays(text):
    """Letters OCR glued on as words of their own ("One was s spicier"); a and I are words."""
    return sum(len(w) == 1 and w.isalpha() and w.lower() not in ("a", "i") for w in text.split())


def _alike(a, b):
    return _likeness(a, b) >= ALIKE


def captions_from(reads, changes, start, end, read=None):
    """Reads [{at, text: OCR boxes}] in time order into captions: neighbours read alike join, keeping the reading
    with fewest stray letters, then the surer. Text change times are estimated using read(frame second) -> OCR boxes:
    try the frame where the band changes most, check the previous frame, then halve the gap if needed. Without
    read, the frame of most change stands (a background brightening under the band can win it)."""
    row = caption_row(reads)

    def caption(boxes):
        kept = caption_block(boxes, row)
        return " ".join(" ".join(b["text"] for b in kept).split()), round(min((b["score"] for b in kept), default=1), 3)

    read_texts = [caption(r["text"]) for r in reads]
    runs = []
    for i, (r, (text, score)) in enumerate(zip(reads, read_texts)):
        beside = [read_texts[j][0] for j in (i - 1, i + 1) if 0 <= j < len(reads)]
        if score < SURE and not any(_alike(text, other) for other in beside):
            continue
        last = runs[-1] if runs else None
        if last and _alike(last["text"], text):
            last["last"] = r["at"]
            if (_strays(text), -score) < (_strays(last["text"]), -last["score"]):
                last.update(text=text, score=score)
        else:
            runs.append({"first": r["at"], "last": r["at"], "text": text, "score": score})

    def change_of_text(before, after):
        between = [(t, d) for t, d in changes if before["last"] < t < after["first"]]
        if not between:
            return round((before["last"] + after["first"]) / 2, 3)
        top = max(range(len(between)), key=lambda i: between[i][1])
        if read is None:
            return between[top][0]
        frames = [t for t, _ in between]

        def shows_before(i):
            text, _ = caption(read(frames[i]))
            return _likeness(text, before["text"]) > _likeness(text, after["text"])

        if not shows_before(top) and (top == 0 or shows_before(top - 1)):
            return frames[top]
        lo, hi = -1, len(frames)
        while hi - lo > 1:
            mid = (lo + hi) // 2
            if shows_before(mid):
                lo = mid
            else:
                hi = mid
        return frames[hi] if hi < len(frames) else after["first"]

    edges = [start, *(change_of_text(a, b) for a, b in zip(runs, runs[1:])), end]
    return [{"from": edges[i], "to": edges[i + 1], "text": r["text"], "score": r["score"]}
            for i, r in enumerate(runs) if r["text"]]


def snap_captions(captions, fps):
    snapped = []
    for c in captions:
        start = round(round(c["from"] * fps) / fps, 4)
        stop = round(round(c["to"] * fps) / fps, 4)
        if stop <= start:
            continue
        snapped.append({**c, "from": start, "to": stop})
    return snapped


def close_caption_gaps(captions, max_gap):
    if not captions or max_gap <= 0:
        return list(captions)
    closed = [dict(c) for c in captions]
    for i in range(len(closed) - 1):
        gap = closed[i + 1]["from"] - closed[i]["to"]
        if 0 < gap <= max_gap:
            closed[i]["to"] = closed[i + 1]["from"]
    return closed


VALID_TEXT_PRESETS = ("default",)

_DROP_PUNCT = set(';!?"“”«»()[]{}¡¿、。，；：！？「」『』【】')


def _is_word_char(ch):
    return bool(ch) and (ch.isalnum() or unicodedata.category(ch).startswith("M"))


def _is_ascii_digit(ch):
    return bool(ch) and ch.isascii() and ch.isdigit()


def strip_subtitle_punctuation(text):
    out = []
    at_line_start = True

    def trim_trailing(include_newlines=False):
        while out and (out[-1] == " " or (include_newlines and out[-1] == "\n")):
            out.pop()

    def emit_space():
        if not at_line_start and out and out[-1] not in (" ", "\n"):
            out.append(" ")

    n = len(text)
    for i, ch in enumerate(text):
        if ch == "\r":
            continue
        if ch == "\n":
            trim_trailing(False)
            if not at_line_start:
                out.append("\n")
                at_line_start = True
            continue
        if ch in (" ", "\t", "—", "–", "…"):
            emit_space()
            continue
        prev = text[i - 1] if i > 0 else ""
        nxt = text[i + 1] if i + 1 < n else ""
        if ch == ".":
            if prev == "." or nxt == ".":
                emit_space()
            elif _is_ascii_digit(prev) and _is_ascii_digit(nxt):
                out.append(ch)
                at_line_start = False
            continue
        if ch in (",", ":"):
            if _is_ascii_digit(prev) and _is_ascii_digit(nxt):
                out.append(ch)
                at_line_start = False
            continue
        if ch == "-":
            if prev == "-" or nxt == "-":
                emit_space()
            elif (_is_word_char(prev) and _is_word_char(nxt)) or (
                not _is_word_char(prev) and _is_ascii_digit(nxt)
            ):
                out.append(ch)
                at_line_start = False
            continue
        if ch in ("'", "’", "‘"):
            if _is_word_char(prev) and _is_word_char(nxt):
                out.append(ch)
                at_line_start = False
            continue
        if ch in _DROP_PUNCT:
            continue
        out.append(ch)
        at_line_start = False
    trim_trailing(True)
    return "".join(out)


def write_text_timeline(path, captions, preset="default"):
    if preset not in VALID_TEXT_PRESETS:
        raise ValueError(f"unsupported subtitle preset {preset!r}; allowed: {', '.join(VALID_TEXT_PRESETS)}")
    items = []
    for c in captions:
        text = strip_subtitle_punctuation(c["text"])
        if not text:
            continue
        items.append({"from": c["from"], "to": c["to"], "text": text})
    doc = {
        "preset": preset,
        "items": items,
    }
    write_text_atomic(
        path,
        json.dumps(doc, indent=2, ensure_ascii=False) + "\n",
        pending=path.with_name(f"{path.name}.{os.getpid()}.tmp"),
    )


def sha256_file(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def resume_reads(prior, plan, source_hash, backend):
    saved = json.loads((prior / "result.json").read_text(encoding="utf-8"))
    previous_plan = saved.get("plan", {})
    fields = ("source", "times", "language", "config", "configSha256", "scoreThreshold", "crop")
    previous_sampling = previous_plan.get("sampling")
    if previous_sampling is None:
        mode = plan["sampling"]["mode"]
        same_sampling = (mode == "image" and previous_plan.get("times") == [None]
                         or mode == "span" and previous_plan.get("closeGap") is not None)
    else:
        same_sampling = previous_sampling == plan["sampling"]
    if (saved.get("schemaVersion") != 1 or saved.get("sourceSha256") != source_hash
            or not same_sampling
            or any(previous_plan.get(field) != plan.get(field) for field in fields)
            or any(saved.get("backend", {}).get(key) != value for key, value in backend.items())):
        raise ValueError("--resume needs the same source bytes, sampling and OCR settings as the previous run")
    cached = {}
    frame_dir = (prior / "frames").resolve()
    times = plan["times"]
    with (prior / "frames.jsonl").open("rb") as journal:
        for entry in journal:
            if not entry.endswith(b"\n"):
                break
            row = json.loads(entry)
            path = row.get("frame", "")
            name = re.fullmatch(r"frames/frame-(\d+)\.(?:png|jpe?g|webp|bmp|tiff?)", path)
            if name is None or not isinstance(row.get("text"), list):
                raise ValueError("invalid frame entry in the prior OCR journal")
            file = (prior / path).resolve()
            if file.parent != frame_dir:
                raise ValueError("a frame in the prior OCR journal leaves its frames folder")
            index = int(name[1])
            at = row.get("sourceSecond")
            refinement = index >= len(times)
            if refinement and (not isinstance(at, (int, float)) or not math.isfinite(at) or at < 0):
                raise ValueError("invalid change-boundary time in the prior OCR journal")
            if not refinement and at != times[index]:
                raise ValueError("a frame in the prior OCR journal does not match its sample time")
            if file.is_file():
                cached[refinement, at] = (file, row)
    return cached


def main():
    parser = argparse.ArgumentParser(prog="bun run media ocr", description=__doc__, allow_abbrev=False,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("source", type=Path)
    parser.add_argument("--at", default="")
    parser.add_argument("--from", dest="start", type=second, default=0.0)
    parser.add_argument("--to", dest="end", type=second)
    parser.add_argument("--frames", type=int)
    parser.add_argument("--captions", action="store_true")
    parser.add_argument("--snap-fps", type=float)
    parser.add_argument("--close-gap", type=float)
    parser.add_argument("--text-out", type=Path)
    parser.add_argument("--preset", default="default", choices=VALID_TEXT_PRESETS)
    parser.add_argument("--score", type=float)
    parser.add_argument("--language")
    parser.add_argument("--config", type=Path)
    parser.add_argument("--crop", type=crop_band)
    parser.add_argument("--out", type=Path, default=os.environ.get("MC_MEDIA_RUN_DIR"))
    parser.add_argument("--resume", type=Path)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    source = args.source.resolve()
    if not source.is_file():
        parser.error(f"not a local file: {source}")
    if args.captions and (args.at or not args.crop):
        parser.error("--captions reads a --crop band (the caption strip) over a span, not --at seconds")
    if args.snap_fps is not None:
        if not args.captions:
            parser.error("--snap-fps requires --captions")
        if not math.isfinite(args.snap_fps) or args.snap_fps <= 0:
            parser.error("--snap-fps must be a positive finite number")
    if args.close_gap is not None:
        if not args.captions:
            parser.error("--close-gap requires --captions")
        if not math.isfinite(args.close_gap) or args.close_gap < 0:
            parser.error("--close-gap must be a non-negative finite number")
    if args.text_out is not None and not args.captions:
        parser.error("--text-out requires --captions")
    text_out = args.text_out.resolve() if args.text_out else None
    args.frames_given = args.frames
    if args.frames is None:
        args.frames = 12
    if args.frames < 1:
        parser.error("--frames must be at least 1")
    if args.score is not None and (not math.isfinite(args.score) or not 0 <= args.score <= 1):
        parser.error("--score must be between 0 and 1")
    if args.config and not args.config.is_file():
        parser.error("--config must be a local RapidOCR YAML file")
    prior = args.resume.resolve() if args.resume else None
    if prior and not all((prior / name).is_file() for name in ("result.json", "frames.jsonl")):
        parser.error("--resume needs an OCR run folder with result.json and frames.jsonl")
    if prior and text_out and text_out.is_relative_to(prior):
        parser.error("--text-out must be outside the previous OCR run")
    image = source.suffix.lower() in (".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff")
    try:
        pins = [second(value) for value in args.at.split(",")] if args.at else []
        if image:
            if pins or args.start or args.end is not None or args.captions:
                parser.error("images do not take video times")
            times = [None]
            sampling = {"mode": "image"}
        else:
            probe = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                                    "-of", "json", str(source)], capture_output=True, text=True, check=True, timeout=15)
            duration = float(json.loads(probe.stdout)["format"]["duration"])
            if not math.isfinite(duration):
                raise ValueError("video duration is not finite")
            end = duration if args.end is None else args.end
            if args.captions and args.frames_given is None:
                args.frames = max(1, math.ceil((end - args.start) * 4))
            times = [round(t, 3) for t in frame_times(args.start, args.end, args.frames, pins, duration)]
            sampling = {"mode": "pins"} if pins else {"mode": "span", "range": [args.start, end]}
    except (argparse.ArgumentTypeError, OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
        parser.error(str(error))
    eff_close_gap = (
        args.close_gap
        if args.close_gap is not None
        else (0.07 if (args.snap_fps is not None or text_out is not None) else 0.0)
    )
    plan = {"source": str(source), "clock": "input-file seconds; images have null time", "times": times,
            "sampling": sampling,
            "language": args.language, "config": str(args.config.resolve()) if args.config else None,
             "configSha256": sha256_file(args.config) if args.config else None,
            "scoreThreshold": args.score, "crop": args.crop,
            "snapFps": args.snap_fps,
            "closeGap": eff_close_gap if args.captions else None,
            "textOut": str(text_out) if text_out else None,
            "preset": (args.preset or None) if text_out else None}
    if args.dry_run:
        print(json.dumps({**plan, **({"resume": str(prior)} if prior else {})}, ensure_ascii=False))
        return 0
    if args.out is None:
        parser.error("--out is required outside bun run media")
    out = args.out.resolve()
    if prior and (out.is_relative_to(prior)
                  or any((out / name).exists() for name in ("result.json", "frames.jsonl", "frames"))):
        parser.error("--resume writes to a fresh evidence folder outside the previous run")
    out.mkdir(parents=True, exist_ok=True)
    frames = out / "frames"
    frames.mkdir(exist_ok=True)
    result = {"schemaVersion": 1, "status": "partial", "plan": plan, "frames": []}

    def save():
        write_text_atomic(
            out / "result.json",
            json.dumps(result, indent=2, ensure_ascii=False, default=str) + "\n",
            pending=out / "result.json.tmp",
        )

    save()
    try:
        from rapidocr import RapidOCR
        from omegaconf import OmegaConf
        params = {} if args.config else {"EngineConfig.onnxruntime.intra_op_num_threads": 2,
                                        "EngineConfig.onnxruntime.inter_op_num_threads": 2}
        if args.score is not None:
            params["Global.text_score"] = args.score
        if not args.config and os.environ.get("MC_MEDIA_MODELS_DIR"):
            params["Global.model_root_dir"] = os.environ["MC_MEDIA_MODELS_DIR"]
        if args.language:
            params["Rec.lang_type"] = args.language
        backend = {"name": "RapidOCR", "version": importlib.metadata.version("rapidocr"),
                   "onnxruntime": importlib.metadata.version("onnxruntime"), "params": params}
        source_hash = sha256_file(source)
        cached = resume_reads(prior, plan, source_hash, backend) if prior else {}
        engine = RapidOCR(config_path=str(args.config) if args.config else None, params=params)
        result["backend"] = backend
        result["sourceSha256"] = source_hash
        if prior:
            result.update(resumedFrom=str(prior), reusedReads=0)
        save()
        changes = band_changes(source, args.crop, args.start, end) if args.captions else None

        def write_captions(complete, read=None):
            """After every read, so a run stopped by its deadline keeps the captions read so far; the last pass reads
            more frames to refine the estimated text change times."""
            reads = [{"at": row["sourceSecond"], "text": row["text"]} for row in result["frames"]]
            until = end if complete else reads[-1]["at"]
            captions = captions_from(reads, changes, args.start, until, read)
            if args.snap_fps is not None:
                captions = snap_captions(captions, args.snap_fps)
            if eff_close_gap > 0:
                captions = close_caption_gaps(captions, eff_close_gap)
            write_text_atomic(
                out / "captions.json",
                json.dumps({"source": str(source), "clock": "input-file seconds", "crop": args.crop,
                            "complete": complete, "readUntil": until, "captions": captions},
                           indent=2, ensure_ascii=False) + "\n",
                pending=out / "captions.json.tmp",
            )
            if complete and text_out:
                write_text_timeline(text_out, captions, args.preset)
            return captions

        origin = None
        band = (["-vf", "crop=w=trunc(iw*{2}):h=trunc(ih*{3}):x=trunc(iw*{0}):y=trunc(ih*{1})".format(*args.crop)]
                if args.crop else [])
        pre_extracted = {}
        if not image and not pins and len(times) > 1 and any((False, at) not in cached for at in times):
            try:
                pre_extracted = extract_span_frames(source, frames, args.start, end, times, args.crop)
            except subprocess.SubprocessError:
                for partial in frames.glob("frame-*.png"):
                    partial.unlink(missing_ok=True)
                pre_extracted = {}
        evidence = (out / "frames.jsonl").open("a", encoding="utf-8")

        def read_frame(index, at, seek):
            file = frames / f"frame-{index:04d}{source.suffix.lower() if image else '.png'}"
            previous = cached.get((index >= len(times), at))
            if previous:
                source_file, row = previous
                shutil.copyfile(source_file, file)
                row = {**row, "frame": file.relative_to(out).as_posix()}
                result["reusedReads"] += 1
            else:
                row = infer_frame(index, at, seek, file)
            evidence.write(json.dumps(row, ensure_ascii=False) + "\n")
            evidence.flush()
            return row

        def infer_frame(index, at, seek, file):
            nonlocal origin
            if index in pre_extracted and pre_extracted[index].is_file():
                file = pre_extracted[index]
            elif image and not band:
                shutil.copyfile(source, file)
            else:
                extract_single_frame(source, file, seek, image=image, band=band)
            if band and origin is None:
                origin = crop_origin(source, args.crop)
            started = time.monotonic()
            read = engine(str(file))
            result["backend"]["config"] = OmegaConf.to_container(engine.cfg, resolve=True, enum_to_str=True)
            dx, dy = origin or (0, 0)
            text = [{"text": txt, "score": float(score), "box": [[x + dx, y + dy] for x, y in box.tolist()]}
                    for txt, score, box in zip(read.txts or (), read.scores or (), read.boxes if read.boxes is not None else ())]
            return {"sourceSecond": at, "frame": file.relative_to(out).as_posix(), "text": text,
                    "secondsElapsed": round(time.monotonic() - started, 4)}

        with evidence:
            for index, at in enumerate(times):
                row = read_frame(index, at, at)
                result["frames"].append(row)
                save()
                if args.captions:
                    write_captions(False)
                print(f"frame {index + 1}/{len(times)}: {len(row['text'])} text regions", flush=True)
            if args.captions:
                extra = {}

                def read_change(at):
                    if at not in extra:
                        extra[at] = read_frame(len(times) + len(extra), at, max(0.0, at - 0.002))["text"]
                    return extra[at]

                captions = write_captions(True, read_change)
                result["changeReads"] = len(extra)
        if args.captions:
            for c in captions:
                print(f'{c["from"]:.3f}-{c["to"]:.3f} {c["text"]}')
            print(out / "captions.json")
            if text_out:
                print(text_out)
        result["status"] = "completed"
        model_root = Path(engine.cfg.Global.model_root_dir)
        result["backend"]["cachedModelSha256"] = {}
        for model in model_root.glob("*.onnx"):
            with model.open("rb") as stream:
                result["backend"]["cachedModelSha256"][model.name] = hashlib.file_digest(stream, "sha256").hexdigest()
    except (Exception, KeyboardInterrupt) as error:
        result.update(status="interrupted" if isinstance(error, KeyboardInterrupt) else "failed", error=str(error))
        print(str(error), file=sys.stderr)
    save()
    if "reusedReads" in result:
        print(f"reused {result['reusedReads']} OCR reads from {prior}")
    print(out / "result.json")
    return 0 if result["status"] == "completed" else 1


if __name__ == "__main__":
    raise SystemExit(main())
