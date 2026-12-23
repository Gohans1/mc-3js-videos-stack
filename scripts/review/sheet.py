"""Contact sheets for self-review, 6 pictures each (3 x 2, 640 wide), in time order.
  bun run sheet                                  every renders/still_*.jpg (make them: bun run render stills --at 1,4),
                                                 to renders/sheet_<n>.jpg; a draft still carries its time and shot under it
  bun run sheet vs [--pairs]                     every renders/vs_still_*.jpg (from render stills --ref), to renders/sheet_vs_<n>.jpg
                                                 (--pairs / --no-diff crops off DIFF x3 for wider 2-panel REF | OURS tiles)
  bun run sheet blind renders/before [--crop x,y,w,h]
                                                 is it really better? before the edit, copy renders/still_*.jpg into an empty renders/before/;
                                                 after it, render the same --at seconds. Each pair that differs goes A | B with sides
                                                 shuffled, strip cut off, to renders/sheet_blind.jpg; the rest are listed by name.
                                                 Prints which side is new: give a fresh reviewer only the sheet
  bun run sheet [renders/still_*.jpg ...] --ref references/ref.mp4 [--out renders/sheet_vs.jpg] [--per-sheet 6]
                                                 pair existing stills (default renders/still_*.jpg) beside matching frames of a
                                                 reference video into 2-panel REF | OURS sheets without re-rendering
  bun run sheet [renders/view_a_4s.jpg renders/view_b_4s.jpg] [--crop x0,y0,x1,y1] [--out renders/grid.jpg] [--per-sheet 6] [--width 640]
                                                 explicit images, globs (.jpg, .jpeg, .png, .webp), or default renders/still_*.jpg
                                                 into captioned grid(s) (default renders/sheet_custom.jpg; --crop crops each image before tiling; --per-sheet paginates into <stem>_0.<ext>, ...; --width is the tile width in pixels, about 360 for ten 9:16 tiles a sheet; --out stays inside the film folder, auto-appends .jpg if omitted)
  bun run sheet renders/draft_video.mp4 10,20,30  only those seconds of a video, to renders/sheet_<video>_<n>.jpg
  bun run sheet renders/draft_video.mp4 10,20,30 --compare references/ref.mp4 [--crop 0.1,0.2,0.5,0.5] [--out renders/cmp.jpg]
                                                 side-by-side REF | OURS tiled montage at those timestamps (normalized 0..1 x,y,w,h or pixel x0,y0,x1,y1 --crop)
  bun run sheet renders/chunks/c02.mp4 62,70     film seconds, as framecheck prints them: a chunk or a span starts at its
                                                 film second by itself (c02: 60 s, span_40-44: 40 s), --start 60 for any other
  bun run sheet renders/draft_video.mp4 shots    the whole film at a glance: one frame from the middle of every shot
  bun run sheet renders/draft_video.mp4 overview bounded compact overview, or overview 10-20/16 for a closer look
  bun run sheet renders/draft_video.mp4 frames 10,20-21/8  persistent native frames; no render, download or model
  bun run sheet renders/draft_video.mp4 frames 37-38/12 --vs references/ref.mp4 [--exact-frames]
                                                 each frame beside the reference's at the same heard second (its file
                                                 second, its exact frame), reference | ours, to vs_*.jpg; overview takes it too;
                                                 --exact-frames decodes via ffmpeg select=eq(n\\,N) by displayed frame index (slower, bit-exact on GOP/H.264)
  bun run sheet references/ref.mp4 frames 7.2 [--grid 50] [--crop 100,500,1000,1600]
                                                 crop each frame to x0,y0,x1,y1 px at full size (--grid 50 rules and labels
                                                 every 50 px in the video's pixels): read where a landmark sits for bun run reference solve's uv
  bun run sheet renders/draft_video.mp4 cut 4    a transition up close: 6 frames from 0.25 s before cut 4 to 0.35 s after,
                                                 (cuts from renders/cuts.json, the render clip that made the video: the shots'
                                                 starts where the lens jumps, and camera keys with cut: true); when the cuts are the shots' starts alone it
                                                 names the shots either side (cut 4: shot 4 into 5, from 0) and the transition
                                                 between them (shotsTimeline row 5 .transition); shots shows each stretch between cuts
Use film seconds for film renders, file seconds for other videos, or --start for a manual offset. TIMES accepts 65, 1:05
or 01:05.250. The shots and cut modes require a current film render at its original offset. Worth a look: a note's (bun run notes), a line's (bun run voice:cues),
a fault's (bun run framecheck), either side of a cut (renders/cuts.json).
Prints each sheet with the seconds on it; open them to look. Run inside the film.

overview: 16-96 evenly spaced samples (16 per sheet, one sheet per 160 s rounded, at most 6).
  Optional A-B[/N] scans one heard-time range: 16 samples by default, N from 1 to 96.
frames TIMES: comma-separated heard seconds and A-B[/N] ranges (4 per range by default, N from 1 to 40).
  At most 96 samples per run; range endpoints must be inside the source (B may equal its end).
  For span_*.mp4 (whose filename/log rounds 30 fps bounds to 2 decimals), run overview omitting A-B first,
  then use each entry's commands.frames (single cell) or exact source.pictureFrom/source.pictureTo from
  index.json (or inset both endpoints by >= 0.02 s) when calling frames A-B/N.
New modes keep their outputs in a fresh renders/review_<name>_<id>/ with index.json: source, requestedTime,
  decoded frame time/sourceTime, sheet/cell (1-16, left to right then down) or native JPEG, and timeline context.
Follow-up commands are argv, --start included: run them as given, even in a new shell.
Open every sheet, then use commands.frames from the index for details; never read small text from a tile.
  Speech and shots come from the current timeline. Stale, external and manually re-aligned files omit those links.
Local only, no credits or model. Up to 96 seeks; extraction and timeline-context subprocesses time out after 30 s.
  Interrupted/failed new runs keep images and complete=false in their index; reruns create a new directory."""
import glob
import json
import math
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from seconds import heard_second, meant  # noqa: E402
from stale import render_context  # noqa: E402
from sheet_view import (  # noqa: E402
    _replace_with_retry, clip_relative_hint, compact_filter, display_size, displayed_index, displayed_time,
    extract_displayed_frame, image_dimensions, load_caption_font, presentation_times, review, sample_aspects, seconds,
    timeline_length, video_bounds,
)
from studio_tell import tell  # noqa: E402

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

R = Path.cwd() / "renders"
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}
args = sys.argv[1:]
if args[:1] == ["help"] or "-h" in args or "--help" in args:
    print(__doc__)
    raise SystemExit


def usage(why, code=2):
    print(why, file=sys.stderr)
    raise SystemExit(code)


def caption_labels(paths):
    stems = [p.stem for p in paths]
    counts = Counter(stems)
    if all(c == 1 for c in counts.values()):
        return stems
    labels = [
        p.stem if counts[p.stem] == 1 else (f"{p.parent.name}/{p.stem}" if p.parent.name else p.name)
        for p in paths
    ]
    dup2 = Counter(labels)
    if any(c > 1 for c in dup2.values()):
        labels = [
            (f"{p.parent.name}/{p.name}" if p.parent.name else p.name)
            if counts[p.stem] > 1 and dup2[lbl] > 1
            else lbl
            for p, lbl in zip(paths, labels)
        ]
    dup3 = Counter(labels)
    if any(c > 1 for c in dup3.values()):
        seen = Counter()
        disambiguated = []
        for lbl in labels:
            if dup3[lbl] > 1:
                seen[lbl] += 1
                disambiguated.append(f"{lbl} ({seen[lbl]})")
            else:
                disambiguated.append(lbl)
        return disambiguated
    return labels


def _allowed_out_roots(cwd_root):
    roots = [cwd_root]
    for parent in (cwd_root, *cwd_root.parents):
        pkg = parent / "package.json"
        if pkg.is_file():
            try:
                data = json.loads(pkg.read_text(encoding="utf-8-sig"))
                if isinstance(data, dict) and isinstance(data.get("live-studio"), dict):
                    roots.append(parent.resolve())
                    break
            except (OSError, ValueError):
                pass
    return roots


def _resolve_out_path(out_arg, default_rel, cwd_root):
    raw_out = out_arg if out_arg is not None else default_rel
    if not raw_out.strip():
        usage("--out path cannot be empty")
    out_path = Path(raw_out)
    if not out_path.is_absolute():
        out_path = cwd_root / out_path
    try:
        resolved_out = out_path.resolve()
    except OSError as e:
        usage(f"invalid --out path {raw_out!r}: {e}")
    roots = _allowed_out_roots(cwd_root)
    if not any(resolved_out.is_relative_to(root) for root in roots):
        usage(f"--out must stay inside the current folder ({cwd_root}), got {raw_out!r}")
    if any(resolved_out == root for root in roots) or resolved_out.is_dir():
        usage(f"--out must name a file, got {raw_out!r}")
    if not resolved_out.suffix:
        resolved_out = resolved_out.with_suffix(".jpg")
    out_ext = resolved_out.suffix.lower()
    if out_ext not in IMAGE_EXTS:
        usage(f"--out must end in .jpg, .jpeg, .png, or .webp, got {raw_out!r}")
    return resolved_out, out_ext


def _display_out(target, cwd_root):
    if target.is_relative_to(cwd_root):
        return target.relative_to(cwd_root).as_posix()
    return target.as_posix()


def _typed_bases(raw):
    here = Path.cwd()
    bun_run_from = Path(os.environ.get("INIT_CWD") or os.environ.get("npm_config_local_prefix") or here)
    if Path(raw).is_absolute() or bun_run_from == here or not bun_run_from.is_relative_to(here):
        return [here]
    return [bun_run_from, here]


def _expand_image_paths(paths):
    def sort_key(p):
        m = re.search(r"_(-?\d+(?:\.\d+)?)s$", p.stem)
        return (0, float(m.group(1)), p.as_posix()) if m else (1, 0.0, p.as_posix())

    img_paths = []
    for raw in paths:
        if any(ch in raw for ch in "*?["):
            for base in _typed_bases(raw):
                matched = [Path(x) for x in glob.glob(str(base / raw))]
                matched = [p for p in matched if p.is_file() and p.suffix.lower() in IMAGE_EXTS]
                if matched:
                    break
            else:
                tried = " or ".join(str(base / raw) for base in _typed_bases(raw))
                usage(f"no image files match {tried}")
            matched.sort(key=sort_key)
            img_paths.extend(matched)
            continue
        candidates = [base / raw for base in _typed_bases(raw)]
        p = next((c for c in candidates if c.exists()), candidates[-1])
        if p.suffix.lower() not in IMAGE_EXTS:
            usage(f"unsupported image {raw}: expected .jpg, .jpeg, .png, or .webp")
        if p.is_dir():
            usage(f"{raw} is a folder, not an image")
        if not p.is_file():
            usage(f"no image file {' or '.join(map(str, candidates))}")
        img_paths.append(p)
    return img_paths


ZOOM = "; --crop x0,y0,x1,y1 zooms one area"


def _parse_crop(crop_arg):
    parts = crop_arg.split(",")
    if len(parts) != 4:
        usage(f"--crop takes x0,y0,x1,y1 in pixels or normalized x,y,w,h in 0..1; got {crop_arg}")
    if all(re.fullmatch(r"(?:\d+(?:\.\d+)?|\.\d+)", p) for p in parts):
        nums = [float(n) for n in parts]
        is_int = all(re.fullmatch(r"\d+", p) for p in parts)
        if not is_int or all(v <= 1.0 for v in nums):
            nx, ny, nw, nh = nums
            if not (0.0 <= nx < 1.0 and 0.0 <= ny < 1.0 and 0.0 < nw <= 1.0 and 0.0 < nh <= 1.0):
                usage(f"normalized --crop x,y,w,h must satisfy 0<=x,y<1 and 0<w,h<=1, got {crop_arg}")
            return ("norm", nx, ny, nw, nh)
        x0, y0, x1, y1 = [int(n) for n in parts]
        if x0 >= x1 or y0 >= y1:
            usage(f"--crop must satisfy x0 < x1 and y0 < y1, got {crop_arg}")
        return ("px", x0, y0, x1, y1)
    usage(f"--crop takes x0,y0,x1,y1 in pixels or normalized x,y,w,h in 0..1; got {crop_arg}")


def _resolve_crop_box(crop, iw, ih, source_label="image"):
    if crop[0] == "norm":
        _, nx, ny, nw, nh = crop
        cx0 = max(0, min(iw, round(nx * iw)))
        cy0 = max(0, min(ih, round(ny * ih)))
        cx1 = max(0, min(iw, round((nx + nw) * iw)))
        cy1 = max(0, min(ih, round((ny + nh) * ih)))
    else:
        _, x0, y0, x1, y1 = crop
        cx0, cy0, cx1, cy1 = max(0, min(x0, iw)), max(0, min(y0, ih)), max(0, min(x1, iw)), max(0, min(y1, ih))
    if cx0 >= cx1 or cy0 >= cy1:
        usage(f"--crop {','.join(map(str, crop[1:]))} lies outside {source_label} ({iw}x{ih})")
    return [cx0, cy0, cx1, cy1]


def _open_rgb_image(path, Image, ImageOps, *, draft_size=None):
    with Image.open(path) as opened:
        if draft_size is not None and opened.format == "JPEG":
            opened.draft("RGB", draft_size)
        im = ImageOps.exif_transpose(opened)
        if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
            rgba = im.convert("RGBA")
            bg = Image.new("RGBA", rgba.size, (20, 20, 24, 255))
            return Image.alpha_composite(bg, rgba).convert("RGB")
        return im.convert("RGB")


def _render_sheet_pages(items, out_arg, *, per_sheet=None, tile_w=640, default_out="renders/sheet_custom.jpg", labels=None, crop=None, error_labels=None, cols=None):
    cwd_root = Path.cwd().resolve()
    resolved_out, out_ext = _resolve_out_path(out_arg, default_out, cwd_root)

    try:
        from PIL import Image, ImageDraw, ImageFont, ImageOps
    except ImportError as e:
        usage(f"Pillow (PIL) is required for image contact sheets: {e}", 1)

    total = len(items)
    all_labels = labels if labels is not None else caption_labels(items)
    page_size = per_sheet if per_sheet is not None else total
    pages = [
        (items[k : k + page_size], all_labels[k : k + page_size], k)
        for k in range(0, total, page_size)
    ]

    caption_h = 34
    gap = 4
    font = load_caption_font(ImageFont, 18)

    written = []
    for page_idx, (page_items, page_labels, offset) in enumerate(pages):
        n = len(page_items)
        if n <= 3:
            auto = n
        elif n == 4:
            auto = 2
        elif n <= 9:
            auto = 3
        elif n <= 16:
            auto = 4
        else:
            auto = min(6, math.ceil(math.sqrt(n)))
        columns = cols or auto
        rows = math.ceil(n / columns)

        canvas = None
        draw = None
        tile_h = 0
        cell_h = 0
        for idx, (item, raw_label) in enumerate(zip(page_items, page_labels)):
            err_name = error_labels[offset + idx] if error_labels is not None else item
            try:
                if callable(item):
                    im = item()
                else:
                    im = _open_rgb_image(item, Image, ImageOps, draft_size=(tile_w, tile_w) if crop is None else None)
                iw, ih = im.size
                if crop is not None:
                    cx0, cy0, cx1, cy1 = _resolve_crop_box(crop, iw, ih, str(err_name))
                    im = im.crop((cx0, cy0, cx1, cy1))
                    iw, ih = im.size
                if canvas is None:
                    tile_h = max(120, min(960, round(tile_w * ih / max(1, iw) / 2) * 2))
                    cell_h = tile_h + caption_h
                    sheet_w = columns * tile_w + (columns + 1) * gap
                    sheet_h = rows * cell_h + (rows + 1) * gap
                    canvas = Image.new("RGB", (sheet_w, sheet_h), (10, 10, 12))
                    draw = ImageDraw.Draw(canvas)
                scale = min(tile_w / max(1, iw), tile_h / max(1, ih))
                nw = max(1, round(iw * scale))
                nh = max(1, round(ih * scale))
                resized = im if (nw, nh) == (iw, ih) else im.resize((nw, nh), Image.Resampling.LANCZOS)
                if resized is not im:
                    im.close()
            except (OSError, ValueError) as e:
                usage(f"could not read image {err_name}: {e}")

            col, row = idx % columns, idx // columns
            x0 = gap + col * (tile_w + gap)
            y0 = gap + row * (cell_h + gap)
            draw.rectangle([x0, y0, x0 + tile_w - 1, y0 + tile_h - 1], fill=(18, 18, 22))
            px = x0 + (tile_w - nw) // 2
            py = y0 + (tile_h - nh) // 2
            canvas.paste(resized, (px, py))
            resized.close()

            cap_y0 = y0 + tile_h
            draw.rectangle([x0, cap_y0, x0 + tile_w - 1, cap_y0 + caption_h - 1], fill=(18, 18, 22))
            label = raw_label
            max_text_w = tile_w - 16
            if draw.textlength(label, font=font) > max_text_w:
                while len(label) > 1 and draw.textlength(label + "...", font=font) > max_text_w:
                    label = label[:-1]
                label = label + "..."
            bbox = draw.textbbox((0, 0), label, font=font)
            text_h = bbox[3] - bbox[1]
            ty = cap_y0 + (caption_h - text_h) // 2 - bbox[1]
            draw.text((x0 + 8, ty), label, fill=(240, 240, 240), font=font)

        target = (
            resolved_out
            if len(pages) == 1
            else resolved_out.with_name(f"{resolved_out.stem}_{page_idx}{resolved_out.suffix}")
        )
        rel_display = _display_out(target, cwd_root)
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
            tmp_out = target.with_name(f".{target.name}.{os.getpid()}.tmp{target.suffix}")
            try:
                if out_ext in (".jpg", ".jpeg"):
                    canvas.save(tmp_out, format="JPEG", quality=92, optimize=True)
                elif out_ext == ".png":
                    canvas.save(tmp_out, format="PNG")
                else:
                    canvas.save(tmp_out, format="WEBP", quality=92)
                _replace_with_retry(tmp_out, target)
            finally:
                tmp_out.unlink(missing_ok=True)
        except OSError as e:
            usage(f"could not write {rel_display}: {e}", 1)
        canvas.close()
        written.append(rel_display)
        print(f"{rel_display}  {', '.join(page_labels)}")

    if len(written) == 1:
        tell(Path.cwd(), f"Laid out {total} image{'s' if total != 1 else ''} to {written[0]}")
        print(f"{total} {'picture' if total == 1 else 'pictures'} -> {written[0]}")
        print(f"next: open it to look{ZOOM if crop is None else ''}")
    else:
        tell(Path.cwd(), f"Laid out {total} images across {len(written)} sheets")
        print(f"{total} pictures -> {len(written)} sheets")
        print(f"next: open them to look{ZOOM if crop is None else ''}")


def build_image_sheet(paths, out_arg, per_sheet=None, tile_w=640, default_out="renders/sheet_custom.jpg", labels_override=None, crop=None):
    img_paths = _expand_image_paths(paths)
    labels = labels_override if labels_override is not None else caption_labels(img_paths)
    _render_sheet_pages(
        img_paths,
        out_arg,
        per_sheet=per_sheet,
        tile_w=tile_w,
        default_out=default_out,
        labels=labels,
        crop=crop,
    )


def _compose_ref_pair(ref_im, our_im, panel_w, divider, badge_font, Image, ImageDraw, tags=("REF", "OURS")):
    rw, rh = ref_im.size
    panel_h = max(120, min(960, round(panel_w * rh / max(1, rw))))
    panel_w = min(panel_w, max(1, round(panel_h * rw / max(1, rh))))
    pair_im = Image.new("RGB", (panel_w * 2 + divider, panel_h), (10, 10, 12))
    for left, im in ((0, ref_im), (panel_w + divider, our_im)):
        scale = min(panel_w / im.width, panel_h / im.height)
        size = (max(1, round(im.width * scale)), max(1, round(im.height * scale)))
        with im.resize(size, Image.Resampling.LANCZOS) as scaled:
            pair_im.paste(scaled, (left + (panel_w - size[0]) // 2, (panel_h - size[1]) // 2))
    draw = ImageDraw.Draw(pair_im)
    for bx, tag in zip((6, panel_w + divider + 6), tags):
        bbox = draw.textbbox((0, 0), tag, font=badge_font)
        tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
        draw.rectangle([bx - 3, 6, bx + tw + 5, 6 + th + 6], fill=(12, 12, 16))
        draw.text((bx + 1, 9 - bbox[1]), tag, fill=(240, 240, 240), font=badge_font)
    return pair_im


def _film_tall():
    conf = json.loads(Path("package.json").read_text(encoding="utf-8-sig")).get("live-studio", {}) if Path("package.json").exists() else {}
    return 16 / 9 if conf.get("ratio") == "9:16" else 9 / 16


def _picture_height(w, h, tall):
    """The film's picture height in a frame this size: all of a final, a draft less its time and shot strip (BAR in render/page.ts), else None."""
    ph = int(w * tall / 2) * 2
    return ph if h in (ph, ph + 2 * round(ph * 0.028)) else None


def _default_stills(src=R, prefix="still_", empty_msg=None):
    rx = re.compile(rf"{re.escape(prefix)}(-?\d+(?:\.\d+)?)s\.jpg")
    found = [(f, rx.fullmatch(f.name)) for f in src.glob(f"{prefix}*.jpg")]
    files = [f for f, m in sorted(((f, m) for f, m in found if m), key=lambda pair: float(pair[1].group(1)))]
    if not files and empty_msg:
        usage(empty_msg)
    return files


def build_ref_stills_sheet(paths, ref_video, out_arg, per_sheet=None, exact_frames=False):
    _resolve_out_path(out_arg, "renders/sheet_vs.jpg", Path.cwd().resolve())
    if not Path(ref_video).is_file():
        usage(f"no {ref_video}: --ref takes a reference video, as references/ref.mp4")
    if paths:
        img_paths = _expand_image_paths(paths)
    else:
        img_paths = _default_stills(
            empty_msg="no renders/still_*.jpg to pair with --ref: bun run render stills --at 1,4,8 first, or pass explicit image paths"
        )
    entries = []
    for p in img_paths:
        m = re.search(r"_(-?\d+(?:\.\d+)?)s$", p.stem)
        if not m:
            usage(f"{p} has no _<sec>s timestamp in its filename; --ref pairs timestamped stills like still_4s.jpg")
        entries.append((p, float(m.group(1))))
    try:
        from PIL import Image, ImageDraw, ImageFont, ImageOps
    except ImportError as e:
        usage(f"Pillow (PIL) is required for --ref contact sheets: {e}", 1)
    try:
        first, stop, origin, _ = video_bounds(ref_video)
        timestamps = presentation_times(ref_video, origin)
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, IndexError, RuntimeError) as e:
        usage(f"{ref_video} is no video ffprobe can read: {e}")
    end = math.nextafter(stop, -math.inf)
    exact_indices = [displayed_index(timestamps, min(max(sec, first), end)) for _, sec in entries]
    seeks = [timestamps[idx] for idx in exact_indices]
    tmp_dir = Path(tempfile.mkdtemp(prefix="sheet-ref-"))
    try:
        aspects = sample_aspects(ref_video, origin, max(seeks))
        pair_factories = []
        pair_labels = []
        badge_font = load_caption_font(ImageFont, 16)
        panel_w = 400
        divider = 4
        for idx, ((still_path, sec), seek) in enumerate(zip(entries, seeks)):
            ref_jpg = tmp_dir / f"ref_{idx:03d}.jpg"
            extract_displayed_frame(
                ref_video, ref_jpg, seek, origin=origin, aspect=aspects.get(round(seek, 9)),
                exact_frame=exact_indices[idx] if exact_frames else None,
            )

            def _make_pair(r_path=ref_jpg, s_path=still_path):
                ref_im = _open_rgb_image(r_path, Image, ImageOps, draft_size=(panel_w, panel_w))
                our_im = _open_rgb_image(s_path, Image, ImageOps, draft_size=(panel_w, panel_w))
                try:
                    rw, rh = ref_im.size
                    ow, oh = our_im.size
                    expected_oh = round(ow * rh / max(1, rw))
                    if oh > expected_oh + 8:
                        cropped = our_im.crop((0, 0, ow, expected_oh))
                        our_im.close()
                        our_im = cropped
                    return _compose_ref_pair(ref_im, our_im, panel_w, divider, badge_font, Image, ImageDraw)
                finally:
                    ref_im.close()
                    our_im.close()

            pair_factories.append(_make_pair)
            pair_labels.append(f"{still_path.stem} ({seconds(sec)}s)")
        _render_sheet_pages(
            pair_factories,
            out_arg,
            per_sheet=per_sheet if per_sheet is not None else 6,
            tile_w=804,
            default_out="renders/sheet_vs.jpg",
            labels=pair_labels,
            error_labels=[str(p) for p, _ in entries],
        )
    except (subprocess.SubprocessError, OSError, ValueError, RuntimeError) as e:
        usage(f"could not build --ref contact sheet from {ref_video}: {e}", 1)
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


def build_blind_sheet(before_dir, per_sheet=None, crop=None):
    before = Path(before_dir)
    if not before.is_dir():
        usage(f"no folder {before_dir}: copy renders/still_*.jpg into an empty one before the edit")
    try:
        from PIL import Image, ImageChops, ImageDraw, ImageFont, ImageOps
    except ImportError as e:
        usage(f"Pillow (PIL) is required for sheet blind: {e}", 1)
    tall = _film_tall()

    def picture(path):
        """A still's frame size and the region to judge; None when it is not a whole frame."""
        im = _open_rgb_image(path, Image, ImageOps)
        ph = _picture_height(*im.size, tall)
        if ph is None:
            return None, None
        im = im.crop((0, 0, im.width, ph))
        return im.size, im if crop is None else im.crop(_resolve_crop_box(crop, *im.size, str(path)))

    pairs, same, lone, unfair = [], [], [], []
    wide = False
    stills = _default_stills(empty_msg="no renders/still_*.jpg: bun run render stills --at <s> first")
    fresh = {p.name for p in stills}
    gone = [p.stem.removeprefix("still_") for p in _default_stills(before) if p.name not in fresh]
    for new in stills:
        old, name = before / new.name, new.stem.removeprefix("still_")
        if not old.is_file():
            lone.append(name)
            continue
        (old_size, a), (new_size, b) = picture(old), picture(new)
        if a is None or b is None or old_size != new_size:
            unfair.append(name)
        elif ImageChops.difference(a, b).getbbox() is None:
            same.append(name)
        else:
            wide = a.width > a.height
            pairs.append((name, old, new))
    if same:
        print(f"same as before: {', '.join(same)}")
    if lone:
        print(f"not in {before_dir}: {', '.join(lone)}")
    if gone:
        print(f"not rendered again: {', '.join(gone)}")
    if unfair:
        print(f"not two whole frames of one size (render without --crop at one --res; for a region, sheet blind --crop): {', '.join(unfair)}")
    if not pairs:
        if same and not lone and not unfair:
            usage("nothing to compare: every still is the same as before, so the edit does not show at these seconds")
        usage("nothing to compare: render the --at seconds of the before stills again, after the edit")
    badge_font = load_caption_font(ImageFont, 16)
    factories, key = [], []
    for name, old, new in pairs:
        new_side = random.SystemRandom().choice("AB")
        key.append(f"{name} new={new_side}")

        def _make_pair(sides=(new, old) if new_side == "A" else (old, new), name=name):
            ims = [picture(path)[1] for path in sides]
            return _compose_ref_pair(*ims, 540, 4, badge_font, Image, ImageDraw, tags=(f"{name} A", f"{name} B"))

        factories.append(_make_pair)
    _render_sheet_pages(
        factories, None, per_sheet=per_sheet or 4, tile_w=1084, default_out="renders/sheet_blind.jpg", cols=1 if wide else None,
        labels=[name for name, _, _ in pairs], error_labels=[str(new) for _, _, new in pairs],
    )
    print(f"key, keep it from the reviewer: {', '.join(key)}")


def build_compare_video_sheet(video, compare_video, secs, start, origin, cmp_video_bounds, out_arg, per_sheet=None, crop=None, exact_frames=False):
    try:
        from PIL import Image, ImageDraw, ImageFont, ImageOps
    except ImportError as e:
        usage(f"Pillow (PIL) is required for --compare contact sheets: {e}", 1)
    cmp_first, cmp_stop, cmp_origin, _ = cmp_video_bounds
    cmp_ctx = render_context(compare_video)
    cmp_render = cmp_ctx["render"]
    cmp_start = cmp_render["start"] if cmp_render else 0.0
    cmp_end = math.nextafter(cmp_stop, -math.inf)

    tmp_dir = Path(tempfile.mkdtemp(prefix="sheet-cmp-"))
    try:
        cmp_times = presentation_times(compare_video, cmp_origin)
        c_exact = [displayed_index(cmp_times, min(max(s - cmp_start, cmp_first), cmp_end)) for s in secs]
        cmp_seeks = [cmp_times[idx] for idx in c_exact]
        cmp_aspects = sample_aspects(compare_video, cmp_origin, max(cmp_seeks)) if cmp_seeks else {}

        ours_times = presentation_times(video, origin)
        o_exact = [displayed_index(ours_times, s - start) for s in secs]
        ours_seeks = [ours_times[idx] for idx in o_exact]
        ours_aspects = sample_aspects(video, origin, max(ours_seeks)) if ours_seeks else {}
        pair_factories = []
        pair_labels = []
        badge_font = load_caption_font(ImageFont, 16)
        panel_w = 400
        divider = 4
        tall = _film_tall()

        def open_picture(path):
            im = _open_rgb_image(path, Image, ImageOps)
            ph = _picture_height(*im.size, tall)
            return im if ph is None else im.crop((0, 0, im.width, ph))

        for idx, (s, o_seek, c_seek) in enumerate(zip(secs, ours_seeks, cmp_seeks)):
            ours_jpg = tmp_dir / f"ours_{idx:03d}.jpg"
            ref_jpg = tmp_dir / f"ref_{idx:03d}.jpg"
            extract_displayed_frame(
                video, ours_jpg, o_seek, origin=origin, aspect=ours_aspects.get(round(o_seek, 9)),
                exact_frame=o_exact[idx] if exact_frames else None,
            )
            extract_displayed_frame(
                compare_video, ref_jpg, c_seek, origin=cmp_origin, aspect=cmp_aspects.get(round(c_seek, 9)),
                exact_frame=c_exact[idx] if exact_frames else None,
            )

            def _make_pair(r_path=ref_jpg, o_path=ours_jpg):
                ref_im, our_im = open_picture(r_path), open_picture(o_path)
                try:
                    if crop is not None:
                        rx0, ry0, rx1, ry1 = _resolve_crop_box(crop, ref_im.width, ref_im.height, str(compare_video))
                        ref_cropped = ref_im.crop((rx0, ry0, rx1, ry1))
                        ref_im.close()
                        ref_im = ref_cropped
                        ox0, oy0, ox1, oy1 = _resolve_crop_box(crop, our_im.width, our_im.height, str(video))
                        our_cropped = our_im.crop((ox0, oy0, ox1, oy1))
                        our_im.close()
                        our_im = our_cropped
                    return _compose_ref_pair(ref_im, our_im, panel_w, divider, badge_font, Image, ImageDraw)
                finally:
                    ref_im.close()
                    our_im.close()

            pair_factories.append(_make_pair)
            pair_labels.append(f"{seconds(s)}s")
        default_out = f"renders/sheet_compare_{Path(video).stem}.jpg"
        _render_sheet_pages(
            pair_factories,
            out_arg,
            per_sheet=per_sheet if per_sheet is not None else 6,
            tile_w=804,
            default_out=default_out,
            labels=pair_labels,
            error_labels=[str(video) for _ in secs],
        )
    except (subprocess.SubprocessError, OSError, ValueError, RuntimeError) as e:
        usage(f"could not build --compare contact sheet from {compare_video}: {e}", 1)
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


def cuts_of(context):
    cuts = context["cuts"] or {}
    if "times" not in cuts:
        usage(cuts.get("reason", "cut metadata unavailable"), 1 if cuts.get("status") == "invalid" else 2)
    return sorted(set(cuts["times"]) - set(cuts.get("runsOn", [])))


USE = "bun run sheet [vs] [--ref <video>], bun run sheet blind <before-folder>, bun run sheet [<img1> [<img2> ...]] [--ref <video>] [--out <path>] [--per-sheet <N>] [--width <px>] [--crop x,y,w,h], or bun run sheet <video> 10,20.5,30 | shots | cut <n> | overview [A-B[/N]] | frames TIMES [--compare <video>] (--help for more)"
pos = []
out_arg = None
per_sheet_arg = None
width_arg = None
vs_arg = None
ref_arg = None
compare_arg = None
grid_arg = None
crop_arg = None
start_arg = None
pairs_mode = False
exact_frames = False
i = 0
while i < len(args):
    a = args[i]
    if a in ("--pairs", "--no-diff"):
        pairs_mode = True
        i += 1
        continue
    if a == "--exact-frames":
        exact_frames = True
        i += 1
        continue
    if a == "--ref" or a.startswith("--ref="):
        if ref_arg is not None:
            usage("--ref may only be passed once")
        ref_arg = a.split("=", 1)[1] if "=" in a else args[i + 1] if i + 1 < len(args) and not args[i + 1].startswith("-") else ""
        if not ref_arg:
            usage("--ref needs the reference video: bun run sheet --ref references/ref.mp4")
        i += 1 if "=" in a else 2
        continue
    if a == "--vs" or a.startswith("--vs="):
        if vs_arg is not None:
            usage("--vs may only be passed once")
        vs_arg = a.split("=", 1)[1] if "=" in a else args[i + 1] if i + 1 < len(args) and not args[i + 1].startswith("-") else ""
        if not vs_arg:
            usage("--vs needs the reference video: bun run sheet renders/draft_video.mp4 frames 37-38/12 --vs references/ref.mp4")
        i += 1 if "=" in a else 2
        continue
    if a == "--compare" or a.startswith("--compare="):
        if compare_arg is not None:
            usage("--compare may only be passed once")
        compare_arg = a.split("=", 1)[1] if "=" in a else args[i + 1] if i + 1 < len(args) and not args[i + 1].startswith("-") else ""
        if not compare_arg:
            usage("--compare needs the other video: bun run sheet renders/draft_video.mp4 1,4,8 --compare references/ref.mp4")
        i += 1 if "=" in a else 2
        continue
    if a == "--grid" or a == "--crop" or a.startswith("--crop="):
        if a.startswith("--crop="):
            if crop_arg is not None:
                usage("--crop may only be passed once")
            crop_arg = a.split("=", 1)[1]
            if not crop_arg:
                usage("--crop needs a value: bun run sheet references/ref.mp4 frames 7.2 --crop 100,500,1000,1600")
            i += 1
            continue
        if i + 1 >= len(args):
            usage(f"{a} needs a value: bun run sheet references/ref.mp4 frames 7.2 --grid 50 --crop 100,500,1000,1600")
        if (grid_arg if a == "--grid" else crop_arg) is not None:
            usage(f"{a} may only be passed once")
        if a == "--grid":
            grid_arg = args[i + 1]
        else:
            crop_arg = args[i + 1]
        i += 2
        continue
    if a == "--start":
        if start_arg is not None:
            usage("--start may only be passed once")
        if i + 1 >= len(args):
            usage("--start needs the film second the video starts at: bun run sheet renders/clip.mp4 frames 62 --start 60")
        start_arg = args[i + 1]
        i += 2
        continue
    if a == "--out":
        if out_arg is not None:
            usage("--out may only be passed once")
        if i + 1 >= len(args) or re.match(r"^--?[a-zA-Z]", args[i + 1]):
            usage("--out needs a path: bun run sheet img1.jpg img2.jpg --out renders/grid.jpg")
        out_arg = args[i + 1]
        i += 2
        continue
    if a.startswith("--out="):
        if out_arg is not None:
            usage("--out may only be passed once")
        out_arg = a.split("=", 1)[1]
        if not out_arg:
            usage("--out needs a path: bun run sheet img1.jpg img2.jpg --out renders/grid.jpg")
        i += 1
        continue
    if a == "--per-sheet":
        if per_sheet_arg is not None:
            usage("--per-sheet may only be passed once")
        if i + 1 >= len(args) or re.match(r"^--?[a-zA-Z]", args[i + 1]):
            usage("--per-sheet needs a positive integer (1-36): bun run sheet 'renders/frame_*.jpg' --per-sheet 6")
        per_sheet_arg = args[i + 1]
        i += 2
        continue
    if a.startswith("--per-sheet="):
        if per_sheet_arg is not None:
            usage("--per-sheet may only be passed once")
        per_sheet_arg = a.split("=", 1)[1]
        if not per_sheet_arg:
            usage("--per-sheet needs a positive integer (1-36): bun run sheet 'renders/frame_*.jpg' --per-sheet 6")
        i += 1
        continue
    if a == "--width" or a.startswith("--width="):
        if width_arg is not None:
            usage("--width may only be passed once")
        width_arg = a.split("=", 1)[1] if "=" in a else args[i + 1] if i + 1 < len(args) else ""
        if not re.fullmatch(r"[1-9]\d*", width_arg) or not 120 <= int(width_arg) <= 1920:
            usage(f"--width is a tile width from 120 to 1920 pixels, got {width_arg!r}")
        i += 1 if "=" in a else 2
        continue
    if re.match(r"^--?[a-zA-Z]", a):
        usage(f"unknown option {a}: {USE}")
    pos.append(a)
    i += 1

is_image_list = any(Path(a).suffix.lower() in IMAGE_EXTS for a in pos)
vs_stills = len(pos) == 1 and pos[0] == "vs"
if pairs_mode and not vs_stills:
    usage("--pairs goes with bun run sheet vs: bun run sheet vs --pairs")
if pos[:1] == ["blind"]:
    for stale in R.glob("sheet_blind*.jpg"):
        if re.fullmatch(r"sheet_blind(_\d+)?", stale.stem):
            stale.unlink()
    if len(pos) != 2 or exact_frames or any(x is not None for x in (ref_arg, vs_arg, compare_arg, grid_arg, start_arg, out_arg)):
        usage("sheet blind takes the folder of before stills, --crop and --per-sheet: bun run sheet blind renders/before")
    if per_sheet_arg is not None and (not re.fullmatch(r"[1-9]\d*", per_sheet_arg) or int(per_sheet_arg) > 36):
        usage(f"--per-sheet must be an integer from 1 to 36, got {per_sheet_arg!r}")
    build_blind_sheet(
        pos[1],
        None if per_sheet_arg is None else int(per_sheet_arg),
        None if crop_arg is None else _parse_crop(crop_arg),
    )
    raise SystemExit
if ref_arg is not None:
    if vs_stills or (pos and not is_image_list):
        usage("--ref pairs stills (or explicit timestamped images) with a reference video: bun run sheet --ref references/ref.mp4")
    if vs_arg is not None or compare_arg is not None or grid_arg is not None or crop_arg is not None or start_arg is not None:
        usage("--ref cannot be combined with --vs, --compare, --grid, --crop, or --start")
    per_sheet = None
    if per_sheet_arg is not None:
        if not re.fullmatch(r"[1-9]\d*", per_sheet_arg) or int(per_sheet_arg) > 36:
            usage(f"--per-sheet must be an integer from 1 to 36, got {per_sheet_arg!r}")
        per_sheet = int(per_sheet_arg)
    build_ref_stills_sheet(pos, ref_arg, out_arg, per_sheet, exact_frames=exact_frames)
    raise SystemExit
if start_arg is not None and (is_image_list or not pos or vs_stills):
    usage("--start goes with a video: bun run sheet renders/clip.mp4 frames 62 --start 60")
if compare_arg is not None and (is_image_list or not pos or vs_stills):
    usage("--compare goes with a video: bun run sheet renders/draft_video.mp4 1,4,8 --compare references/ref.mp4")
if compare_arg is not None and vs_arg is not None:
    usage("pass --compare or --vs, not both")
default_stills = not pos and not vs_stills and any(v is not None for v in (out_arg, per_sheet_arg, width_arg, crop_arg))
if width_arg is not None and (ref_arg is not None or not (is_image_list or default_stills)):
    usage("--width is only for image lists: bun run sheet 'renders/still_*.jpg' --width 360")
if is_image_list or default_stills:
    if grid_arg is not None:
        usage("--grid is only for video frames: bun run sheet <video> frames <times> --grid 50")
    crop = _parse_crop(crop_arg) if crop_arg is not None else None
    per_sheet = None
    if per_sheet_arg is not None:
        if not re.fullmatch(r"[1-9]\d*", per_sheet_arg) or int(per_sheet_arg) > 36:
            usage(f"--per-sheet must be an integer from 1 to 36, got {per_sheet_arg!r}")
        per_sheet = int(per_sheet_arg)
    paths = (
        pos
        if is_image_list
        else [
            str(p)
            for p in _default_stills(
                empty_msg="no renders/still_*.jpg to lay out: bun run render stills --at 1,4,8 first, or pass explicit image paths"
            )
        ]
    )
    build_image_sheet(paths, out_arg, per_sheet, int(width_arg or 640), crop=crop)
    raise SystemExit
args = [] if vs_stills else pos
mode = args[1] if len(args) >= 2 and args[1] in ("shots", "cut", "overview", "frames") else ""
if compare_arg is not None and mode in ("overview", "frames"):
    vs_arg = compare_arg
    compare_arg = None
if out_arg is not None and compare_arg is None and mode not in ("overview", "frames"):
    _resolve_out_path(out_arg, "renders/sheet_custom.jpg", Path.cwd().resolve())
if per_sheet_arg is not None and compare_arg is None:
    usage("--per-sheet is only for image lists or --compare: bun run sheet 'renders/frame_*.jpg' --per-sheet 6")
if len(args) == 1 and not Path(args[0]).exists() and not re.fullmatch(r"[\d.,:]+", args[0]):
    usage(f"no {args[0]}: bun run sheet <video> 10,20.5,30, a video from renders/ (bun run render clip makes one)")
if mode == "overview":
    valid_count = len(args) in (2, 3)
elif mode == "frames":
    valid_count = len(args) >= 3 and any(tok.strip(",") for tok in args[2:])
else:
    valid_count = len(args) in (0, 2, 3) and (len(args) == 3) == (mode == "cut")
if vs_arg is not None and mode not in ("overview", "frames"):
    usage("--vs goes with frames or overview: bun run sheet renders/draft_video.mp4 frames 37-38/12 --vs references/ref.mp4")
if vs_arg is not None and not Path(vs_arg).is_file():
    usage(f"no {vs_arg}: --vs takes the reference video in the film, as references/ref.mp4")
if compare_arg is not None and not Path(compare_arg).is_file():
    usage(f"no {compare_arg}: --compare takes a video file, as references/ref.mp4")
if vs_arg is not None or compare_arg is not None or grid_arg is not None or crop_arg is not None:
    try:
        import PIL  # noqa: F401
    except ImportError as e:
        usage(f"Pillow (PIL) is required for {'--vs/--compare pairs' if (vs_arg is not None or compare_arg is not None) else 'a --grid or --crop'}: {e}", 1)
grid = None
parsed_crop = _parse_crop(crop_arg) if crop_arg is not None else None
if grid_arg is not None:
    if mode != "frames" or vs_arg is not None or compare_arg is not None:
        usage("--grid goes with frames, one video at a time (no --vs): bun run sheet references/ref.mp4 frames 7.2 --grid 50 ...")
    if not re.fullmatch(r"[1-9]\d*", grid_arg):
        usage(f"--grid takes a pixel step, as --grid 50; got {grid_arg}")
    grid = {"step": int(grid_arg), "crop": parsed_crop}
elif parsed_crop is not None:
    if mode == "overview" or vs_stills:
        usage("--crop does not go with overview or vs: use frames, timestamps, --compare, or image lists")
    if mode == "frames":
        if vs_arg is not None or compare_arg is not None:
            usage("--crop with frames goes with one video at a time (no --vs): bun run sheet references/ref.mp4 frames 7.2 --crop ...")
        grid = {"step": None, "crop": parsed_crop}
per_sheet_val = None
if per_sheet_arg is not None:
    if not re.fullmatch(r"[1-9]\d*", per_sheet_arg) or int(per_sheet_arg) > 36:
        usage(f"--per-sheet must be an integer from 1 to 36, got {per_sheet_arg!r}")
    per_sheet_val = int(per_sheet_arg)
if not valid_count:
    why = ("cut takes a number: bun run sheet <video> cut 4" if mode == "cut" else
           "the video needs its seconds too" if len(args) == 1 else f"one video at a time, got {len(args)} words")
    usage(f"{why}: bun run sheet <video> {mode} {'TIMES' if mode == 'frames' else '[A-B[/N]]'}" if mode in ("overview", "frames") else f"{why}: {USE}")

def _layout_sheet(src, name, *, vs_stills, parsed_crop, pairs_mode, out_arg):
    stem_prefix = "vs_still_" if vs_stills else "still_"
    try:
        files = _default_stills(
            src,
            prefix=stem_prefix,
            empty_msg=(
                "no renders/vs_still_*.jpg to lay out: bun run render stills --at 1,4,8 --ref references/ref.mp4 first"
                if vs_stills
                else "no renders/still_*.jpg to lay out: bun run render stills --at 1,4,8 first, or bun run sheet <video> 10,20,30"
            ),
        )
        cwd_root = Path.cwd().resolve()
        resolved_out_pair = _resolve_out_path(out_arg, f"renders/{name}0.jpg", cwd_root) if out_arg is not None else None
        R.mkdir(exist_ok=True)
        if out_arg is None:
            for old in R.glob(f"{name}*.jpg"):
                if re.fullmatch(re.escape(name) + r"\d+\.jpg", old.name):
                    old.unlink()
        w, h = image_dimensions(files[0])
        crop_prefix = ""
        tile_w = 640
        if parsed_crop is not None and not vs_stills:
            cx0, cy0, cx1, cy1 = _resolve_crop_box(parsed_crop, w, h, str(files[0]))
            cw, ch = cx1 - cx0, cy1 - cy0
            crop_prefix = f"crop={cw}:{ch}:{cx0}:{cy0},"
            w, h = cw, ch
        if vs_stills and pairs_mode:
            cropped_w = max(2, (2 * w - 12) // 3)
            crop_prefix = "crop=trunc((2*iw-12)/3):ih:0:0,"
            w = cropped_w
            tile_w = 800
        TH = max(2, round(tile_w * h / w / 2) * 2)
        fit = crop_prefix + compact_filter(tile_w, TH, pad=True)
        sheet_count = (len(files) + 5) // 6
        for i in range(0, len(files), 6):
            grp = files[i:i + 6]
            inp, filt = [], ""
            for k, f in enumerate(grp):
                inp += ["-i", str(f)]
                filt += f"[{k}:v]{fit}[v{k}];"
            n = len(grp)
            while n % 3:
                inp += ["-f", "lavfi", "-i", f"color=black:s={tile_w}x{TH}"]
                filt += f"[{n}:v]null[v{n}];"
                n += 1
            filt += "".join(f"[v{k}]" for k in range(n)) + f"xstack=inputs={n}:layout=" + "|".join(f"{(k % 3) * tile_w}_{(k // 3) * TH}" for k in range(n))
            if resolved_out_pair is not None:
                resolved_out, _ = resolved_out_pair
                target = resolved_out if sheet_count == 1 else resolved_out.with_name(f"{resolved_out.stem}_{i // 6}{resolved_out.suffix}")
                target.parent.mkdir(parents=True, exist_ok=True)
            else:
                target = R / f"{name}{i // 6}.jpg"
            tmp_target = target.with_name(f".{target.name}.{os.getpid()}.tmp{target.suffix}")
            try:
                subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", *inp, "-filter_complex", filt, "-frames:v", "1", str(tmp_target)], stdin=subprocess.DEVNULL, check=True, timeout=120)
                _replace_with_retry(tmp_target, target)
            finally:
                tmp_target.unlink(missing_ok=True)
            print(f"{_display_out(target, cwd_root)}  {', '.join(f.stem.removeprefix(stem_prefix) for f in grp)}")
        return files
    except (subprocess.SubprocessError, OSError, ValueError, RuntimeError) as e:
        usage(f"could not lay out frames from {src}: {e}", 1)


tmp, header, after = None, None, ""
if args:
    video = args[0]
    if Path(video).is_dir():
        usage(f"{video} is a folder, not a video: give it a render's mp4, as renders/draft_video.mp4")
    videos = ", ".join(sorted(p.relative_to(Path.cwd()).as_posix() for p in R.rglob("*.mp4"))[:8]) or "none yet"
    if not Path(video).is_file():
        usage(f"no {video} (the videos here: {videos}); a new one: bun run render clip")
    context = render_context(video)
    render = context["render"]
    if start_arg is not None:
        start = heard_second(start_arg)
        if start is None or not 0 <= start < 1e6:
            usage(f"--start takes the film second the video starts at (65, 1:05 or 01:05.250), got {start_arg!r}")
    else:
        start = render["start"] if render else 0.0
        if start >= 1e6:
            usage(f"{video} starts at film second {start:.15g} by its name, past any film: --start <s> says where it starts")
    native_start = render["start"] if render else 0
    manual = abs(start - native_start) > 0.000001
    if not manual:
        start = native_start
    linked = bool(render and not context["stale"] and not manual)
    clock = "manual" if manual else "film" if render else "file"
    if mode in ("shots", "cut") and not linked:
        reason = context.get("error") or (context["stale"] or {}).get("message") or "no current cut context for this source and offset"
        usage(f"{reason}; use bun run sheet \"{video}\" overview or frames TIMES")
    try:
        first, stop, origin, stream = video_bounds(video)
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, IndexError, RuntimeError):
        usage(f"{video} is no video ffprobe can read (the videos here: {videos})")
    picture_from = round(start + first, 9)
    picture_to = max(start + stop, round(start + stop, 9))
    end = math.nextafter(picture_to, -math.inf)

    if mode in ("overview", "frames"):
        cwd_root = Path.cwd().resolve()
        review_out_dir = None
        review_out_img = None
        if out_arg is not None:
            if not out_arg.strip():
                usage("--out path cannot be empty")
            cand = Path(out_arg)
            if not cand.is_absolute():
                cand = cwd_root / cand
            try:
                resolved_out = cand.resolve()
            except OSError as e:
                usage(f"invalid --out path {out_arg!r}: {e}")
            roots = _allowed_out_roots(cwd_root)
            if not any(resolved_out.is_relative_to(root) for root in roots):
                usage(f"--out must stay inside the current folder ({cwd_root}), got {out_arg!r}")
            if any(resolved_out == root for root in roots):
                usage(f"--out must name a path inside the folder, got {out_arg!r}")
            ext = resolved_out.suffix.lower()
            if ext in IMAGE_EXTS:
                if resolved_out.is_dir():
                    usage(f"--out must name a file, got {out_arg!r}")
                review_out_img = (resolved_out, ext)
            elif not ext:
                if resolved_out.is_file():
                    usage(f"--out directory path is an existing file: {out_arg!r}")
                review_out_dir = resolved_out
            else:
                usage(f"--out for {mode} must be a folder or end in .jpg, .jpeg, .png, or .webp, got {out_arg!r}")
        if grid and grid["crop"] is not None:
            if grid["crop"][0] == "px":
                grid["crop"] = list(grid["crop"][1:])
            else:
                w_disp, h_disp = display_size(stream)
                grid["crop"] = _resolve_crop_box(grid["crop"], w_disp, h_disp, video)
        spec_arg = (
            ",".join(part for tok in args[2:] for part in tok.split(",") if part)
            if mode == "frames"
            else (args[2] if len(args) == 3 else None)
        )
        _, review_data = review(
            video, mode, spec_arg, start, first, stop, origin, stream, context, clock,
            vs=vs_arg, grid=grid, exact_frames=exact_frames, out_dir=review_out_dir,
        )
        if review_out_img is not None:
            resolved_out, out_ext = review_out_img
            resolved_out.parent.mkdir(parents=True, exist_ok=True)
            src_paths = (
                list(dict.fromkeys(Path(e["sheet"]) for e in review_data["entries"] if "sheet" in e))
                if mode == "overview"
                else [Path(e.get("vs", e["frame"])) for e in review_data["entries"] if e.get("vs") or e.get("frame")]
            )
            if len(src_paths) == 1:
                targets = [(src_paths[0], resolved_out)]
            else:
                targets = [
                    (sp, resolved_out.with_name(f"{resolved_out.stem}_{idx:02d}{resolved_out.suffix}"))
                    for idx, sp in enumerate(src_paths, 1)
                ]
            for sp, dst in targets:
                tmp_dst = dst.with_name(f".{dst.name}.{os.getpid()}.tmp{dst.suffix}")
                try:
                    if out_ext in (".jpg", ".jpeg"):
                        shutil.copyfile(sp, tmp_dst)
                    else:
                        from PIL import Image
                        with Image.open(sp) as im:
                            im.convert("RGB").save(tmp_dst, format="PNG" if out_ext == ".png" else "WEBP", quality=92)
                    _replace_with_retry(tmp_dst, dst)
                finally:
                    tmp_dst.unlink(missing_ok=True)
                print(f"out: {_display_out(dst, cwd_root)}")
        raise SystemExit

    if mode == "shots":
        ends = cuts_of(context)
        edges = [picture_from, *[c for c in ends if picture_from < c < picture_to], picture_to]
        shots = [(a, b) for a, b in zip(edges, edges[1:]) if b - a > 0.05] or [(edges[0], edges[-1])]
        secs = [min((a + b) / 2, end) for a, b in shots]
        short = len(edges) - 1 - len(shots)
        header = (f"{len(shots)} shots between the render's cuts: a frame from the middle of each, in order"
                  f"{f' ({short} under 0.05 s left out)' if short > 0 else ''}")
    elif mode == "cut":
        ends = cuts_of(context)
        if not ends:
            usage(f"the render has no cuts: the film is one shot (bun run sheet {video} shots shows it)")
        if not re.fullmatch(r"\d+", args[2]) or int(args[2]) >= len(ends):
            usage(f"cut takes a number 0-{len(ends) - 1} ({len(ends)} in the render), got {args[2]}")
        n = int(args[2])
        c = ends[n]
        if not picture_from <= c < picture_to:
            usage(f"cut {n} is at {c:.2f} s, outside {video} (film seconds {start:g}-{seconds(picture_to)})")
        secs = [min(max(c + d, picture_from), end) for d in (-0.25, -0.15, -0.05, 0.05, 0.15, 0.35)]
        try:
            conf = json.loads(Path("package.json").read_text(encoding="utf-8-sig")).get("live-studio", {}) if Path("package.json").exists() else {}
            rows_file = conf.get("shotsTimeline") if isinstance(conf, dict) else None
            rows = json.loads(Path(rows_file).read_text(encoding="utf-8-sig")) if isinstance(rows_file, str) and Path(rows_file).exists() else None
        except (ValueError, OSError):
            rows_file, rows = None, None
        meet = ""
        if isinstance(rows, list) and len(rows) == len(ends) + 1 and isinstance(rows[n], dict) and isinstance(rows[n + 1], dict):
            a, b = rows[n], rows[n + 1]
            tr = b.get("transition") if isinstance(b.get("transition"), dict) else {}
            tlen = tr.get("len", 0)
            fx = f"{tr.get('fx')} {tlen if isinstance(tlen, (int, float)) else 0:g} s ({rows_file} [{n + 1}].transition)" if tr.get("fx") else f"a hard cut (a transition goes in {rows_file} [{n + 1}].transition)"
            meet = f': from shot {n} "{a.get("name", "")}" into shot {n + 1} "{b.get("name", "")}", {fx}'
        header = f"cut {n} at {c:.2f} s{meet}; frames from 0.25 s before to 0.35 s after"
        after = (f"; bun run at {seconds(c)} names every row that places it" if c < timeline_length(Path.cwd())
                 else f"; bun run render stills --at {seconds(c)} --list shows the live scene there")

    else:
        secs = [heard_second(s) for s in args[1].split(",")]
        if None in secs:
            usage(f"takes heard seconds (65, 1:05 or 01:05.250), with commas; got {args[1]}{next((meant(s) for s in args[1].split(',') if meant(s)), '')}")
        out = sorted({s for s in secs if not picture_from <= s <= picture_to})
        if out:
            hint = clip_relative_hint(picture_from, picture_to - picture_from, clock, picture_to, *out)
            usage(f"{video} holds {clock} seconds {seconds(picture_from)}-{seconds(picture_to)}; outside it: {', '.join(f'{s:g}' for s in out)}{hint}")
    secs = sorted({round(min(s, end), 9) for s in secs})
    if compare_arg is not None:
        try:
            cmp_bounds = video_bounds(compare_arg)
        except (OSError, subprocess.SubprocessError, ValueError, KeyError, IndexError, RuntimeError) as e:
            usage(f"{compare_arg} is no video ffprobe can read: {e}")
        build_compare_video_sheet(video, compare_arg, secs, start, origin, cmp_bounds, out_arg, per_sheet=per_sheet_val, crop=parsed_crop, exact_frames=exact_frames)
        raise SystemExit
    if start:
        label = "--start" if start_arg is not None else f"the {render['kind']}'s start"
        print(f"{clock} seconds from {start:g} s on ({label})")
    elif clock != "film":
        print(f"{clock} seconds from 0")
    if header:
        print(header)
    if context["stale"]:
        print(f"STALE: {context['stale']['message']}")
    elif "error" in context:
        print(context["error"], file=sys.stderr)
    what = "every shot" if mode == "shots" else f"cut {args[2]}" if mode else ", ".join(f"{s:g}" for s in secs[:8]) + " s"
    lit = {"at": secs[0], "to": secs[-1]} if mode == "cut" else {"at": secs[0]} if len(secs) == 1 else {}
    tell(Path.cwd(), f"Looking at frames of {Path(video).as_posix()}: {what}", **(lit if linked else {}))
    tmp = Path(tempfile.mkdtemp(prefix="sheet-"))
    try:
        try:
            timestamps = presentation_times(video, origin)
            indices = [displayed_index(timestamps, s - start) for s in secs]
            seeks = [timestamps[idx] for idx in indices]
            aspects = sample_aspects(video, origin, seeks[-1])
            for s, idx, seek in zip(secs, indices, seeks):
                named = seconds(s)
                extract_displayed_frame(
                    video, tmp / f"still_{named}s.jpg", seek, origin=origin,
                    aspect=aspects.get(round(seek, 9)),
                    exact_frame=idx if exact_frames else None,
                )
        except (subprocess.SubprocessError, OSError, ValueError, RuntimeError) as e:
            usage(f"ffmpeg could not read frames from {video}: {e}", 1)
        src, name = tmp, f"sheet_{Path(video).stem}_{'shots_' if mode == 'shots' else f'cut{args[2]}_' if mode else ''}"
        files = _layout_sheet(src, name, vs_stills=vs_stills, parsed_crop=parsed_crop, pairs_mode=pairs_mode, out_arg=out_arg)
    finally:
        if tmp:
            shutil.rmtree(tmp, ignore_errors=True)
else:
    src = R
    name = "sheet_vs_" if vs_stills else "sheet_"
    tell(Path.cwd(), "Looking at the rendered ref-vs-ours stills" if vs_stills else "Looking at the rendered stills")
    files = _layout_sheet(src, name, vs_stills=vs_stills, parsed_crop=parsed_crop, pairs_mode=pairs_mode, out_arg=out_arg)
sheets = (len(files) + 5) // 6
print(len(files), "pictures ->", sheets, "sheet" if sheets == 1 else "sheets")
zoom = ZOOM if parsed_crop is None and not vs_stills and mode != "overview" else ""
print(f"next: open {'it' if sheets == 1 else 'them'} to look{after}{zoom}")
