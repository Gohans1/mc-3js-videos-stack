#!/usr/bin/env python3
"""Extract zero-halo transparent ink/calligraphy plates via optical-density alpha inversion."""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
from pathlib import Path

import numpy as np
from PIL import Image

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")


def parse_hex(hex_str: str) -> tuple[int, int, int]:
    cleaned = hex_str.strip().lstrip("#")
    if len(cleaned) == 3:
        cleaned = "".join(c * 2 for c in cleaned)
    if len(cleaned) != 6:
        raise ValueError(f"Invalid hex color: {hex_str}")
    return (int(cleaned[0:2], 16), int(cleaned[2:4], 16), int(cleaned[4:6], 16))


def extract_ink(
    input_path: str | Path,
    output_path: str | Path,
    *,
    top_hex: str = "#fffdf7",
    bottom_hex: str = "#ebd39c",
    polarity: str = "auto",
    bg_margin: float = 0.08,
    ink_cutoff: float = 0.16,
    gamma: float = 0.88,
    pad: int = 12,
    max_width: int = 1200,
    quality: int = 92,
) -> dict[str, object]:
    """Invert optical density on a high-contrast plate and write un-premultiplied RGBA output."""
    if not math.isfinite(gamma) or gamma <= 0:
        raise ValueError(f"gamma must be positive, got {gamma!r}")
    if pad < 0:
        raise ValueError(f"pad must be non-negative, got {pad!r}")

    with Image.open(input_path) as src:
        img = src.convert("RGB")
    if max_width > 0 and img.width > max_width:
        ratio = max_width / img.width
        img = img.resize((max_width, max(1, int(img.height * ratio))), Image.Resampling.LANCZOS)

    rgb = np.asarray(img, dtype=np.float32) / 255.0
    h, w, _ = rgb.shape
    luma = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]

    xs = np.arange(0, w, max(1, w // 120))
    ys = np.arange(0, h, max(1, h // 120))
    border = np.sort(
        np.concatenate([luma[0, xs], luma[h - 1, xs], luma[ys, 0], luma[ys, w - 1]])
    )
    bg_med = float(border[len(border) // 2])
    mode = ("dark-on-light" if bg_med >= 0.5 else "light-on-dark") if polarity == "auto" else polarity
    if mode not in ("dark-on-light", "light-on-dark"):
        raise ValueError(f"Unsupported polarity/mode: {mode!r}")

    if mode == "dark-on-light":
        bg_floor = min(0.98, max(0.55, float(border[int(len(border) * 0.10)]) - bg_margin))
        ink_ceil = min(bg_floor - 0.15, ink_cutoff)
        raw = (bg_floor - luma) / max(1e-4, abs(bg_floor - ink_ceil))
    else:
        bg_floor = max(0.02, min(0.45, float(border[int(len(border) * 0.90)]) + bg_margin))
        ink_ceil = max(bg_floor + 0.15, 1.0 - ink_cutoff)
        raw = (luma - bg_floor) / max(1e-4, abs(bg_floor - ink_ceil))

    raw_clipped = np.clip(raw, 0.0, 1.0)
    alpha = np.round((raw_clipped ** float(gamma)) * 255.0).astype(np.uint8)

    nz_y, nz_x = np.nonzero(alpha > 8)
    if nz_y.size == 0:
        raise RuntimeError(f"No ink strokes detected (mode={mode}, bg_med={bg_med:.2f}).")

    x0 = max(0, int(nz_x.min()) - pad)
    y0 = max(0, int(nz_y.min()) - pad)
    x1 = min(w, int(nz_x.max()) + 1 + pad)
    y1 = min(h, int(nz_y.max()) + 1 + pad)
    alpha_crop = alpha[y0:y1, x0:x1]
    ch, cw = alpha_crop.shape

    tr, tg, tb = parse_hex(top_hex)
    br, bg, bb = parse_hex(bottom_hex)
    t = np.linspace(0.0, 1.0, ch, dtype=np.float32) if ch > 1 else np.zeros(1, dtype=np.float32)
    st = t * t * (3.0 - 2.0 * t)

    out = np.empty((ch, cw, 4), dtype=np.uint8)
    grad_r = np.round(tr + (br - tr) * st).astype(np.uint8)[:, None]
    grad_g = np.round(tg + (bg - tg) * st).astype(np.uint8)[:, None]
    grad_b = np.round(tb + (bb - tb) * st).astype(np.uint8)[:, None]
    out[:, :, 0] = grad_r
    out[:, :, 1] = grad_g
    out[:, :, 2] = grad_b
    out[:, :, 3] = alpha_crop

    out_path = Path(output_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_img = Image.fromarray(out, mode="RGBA")
    if out_path.suffix.lower() == ".webp":
        out_img.save(out_path, "WEBP", quality=quality, method=6, exact=True)
    else:
        out_img.save(out_path, "PNG", optimize=True)

    return {
        "output": str(out_path),
        "width": cw,
        "height": ch,
        "bytes": os.path.getsize(out_path),
        "mode": mode,
        "bgFloor": round(bg_floor, 4),
        "inkCeil": round(ink_ceil, 4),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Extract zero-halo dry-brush ink lettering to transparent WebP or PNG."
    )
    parser.add_argument("input", help="Source high-contrast calligraphy or ink image")
    parser.add_argument("output", help="Destination .webp or .png path")
    parser.add_argument("--top-color", default="#fffdf7", help="Top gradient hex color (default: #fffdf7)")
    parser.add_argument("--bottom-color", default="#ebd39c", help="Bottom gradient hex color (default: #ebd39c)")
    parser.add_argument("--polarity", choices=["auto", "dark-on-light", "light-on-dark"], default="auto")
    parser.add_argument("--bg-margin", type=float, default=0.08, help="Safety margin away from sampled border luminance")
    parser.add_argument("--ink-cutoff", type=float, default=0.16, help="Luminance distance from pure ink treated as opaque")
    parser.add_argument("--gamma", type=float, default=0.88, help="Optical-density gamma (<1 keeps wispy bristles)")
    parser.add_argument("--pad", type=int, default=12, help="Transparent padding around trimmed ink bounds in pixels")
    parser.add_argument("--max-width", type=int, default=1200, help="Resize master width before extraction (0 disables)")
    parser.add_argument("--quality", type=int, default=92, help="WebP quality 1-100 (default: 92)")
    parser.add_argument("--json", action="store_true", help="Print JSON metadata to stdout")
    args = parser.parse_args(argv)

    try:
        info = extract_ink(
            args.input,
            args.output,
            top_hex=args.top_color,
            bottom_hex=args.bottom_color,
            polarity=args.polarity,
            bg_margin=args.bg_margin,
            ink_cutoff=args.ink_cutoff,
            gamma=args.gamma,
            pad=args.pad,
            max_width=args.max_width,
            quality=args.quality,
        )
    except (OSError, ValueError, RuntimeError) as exc:
        print(f"extract-ink-alpha failed: {exc}", file=sys.stderr)
        return 1

    if args.json:
        print(json.dumps(info))
    else:
        print(
            f"Saved {info['output']} ({info['width']}x{info['height']}, "
            f"{info['bytes'] / 1024:.1f} KB, detected={info['mode']})"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
