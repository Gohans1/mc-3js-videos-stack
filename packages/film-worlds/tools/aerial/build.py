"""Rings of ground from fetch.py and grid.py to what the world loads: python build.py <place folder> <out folder>
<place>/far, outer and inner lie round one centre. For each ring: <ring>.webp (photograph, alpha 128 where there is water, 255 on land)
and <ring>.bin for mesh.mjs (heights in metres, float32, rows from the north) with <ring>.kind (1 where a building stands)."""
import json, math, sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from scipy import ndimage

place, out = Path(sys.argv[1]), Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
Image.MAX_IMAGE_PIXELS = None
WORLD = 6378137 * math.pi


def mosaic(ring, about):
    if "photo" in about:
        p = about["photo"]
        rows = [np.hstack([cv2.imread(str(ring / "photo" / f"rgb_{j:02}_{i:02}.jpg")) for i in range(p["tiles"])]) for j in range(p["tiles"])]
        px = round((about["box"][2] - about["box"][0]) / p["step"] * p["px"])
        return np.vstack(rows)[:px, :px]
    t, b = about["tiles"], about["box"]
    rows = [np.hstack([cv2.imread(str(ring / "tiles" / f"{t['zoom']}_{y}_{x}.jpg")) for x in range(t["x0"], t["x1"] + 1)]) for y in range(t["y0"], t["y1"] + 1)]
    m, s = np.vstack(rows), t["size"] / 256
    left, top = -WORLD + t["x0"] * t["size"], WORLD - t["y0"] * t["size"]
    return m[round((top - b[3]) / s):round((top - b[1]) / s), round((b[0] - left) / s):round((b[2] - left) / s)]


def smooth(picture, mask, sigma):
    w = cv2.GaussianBlur(mask.astype(np.float32), (0, 0), sigma) + 1e-4
    return cv2.GaussianBlur(picture.astype(np.float32) * mask[..., None], (0, 0), sigma) / w[..., None]


def fill_black(picture):
    n = len(picture) // 8
    missing = ndimage.binary_dilation(ndimage.binary_opening(cv2.resize(picture, (n, n), interpolation=cv2.INTER_AREA).max(2) < 6), iterations=2)
    if not missing.any():
        return picture, np.zeros(picture.shape[:2], bool)
    small = cv2.resize(picture, (n, n), interpolation=cv2.INTER_AREA).astype(np.float32)
    known = ~missing
    for sigma in (50, 19, 6, 2):
        near = cv2.GaussianBlur(known.astype(np.float32), (0, 0), sigma) > 0.02
        small[missing & near] = smooth(small, known, sigma)[missing & near]
    size = picture.shape[1::-1]
    hole = cv2.resize(missing.astype(np.float32), size) > 0.5
    return np.where(hole[..., None], cv2.resize(small, size), picture).clip(0, 255).astype(np.uint8), hole


def watery(picture):
    b, g, r = (cv2.GaussianBlur(picture, (0, 0), 1.5)[..., i].astype(np.float32) for i in range(3))
    grey = cv2.cvtColor(picture, cv2.COLOR_BGR2GRAY).astype(np.float32)
    rough = np.sqrt(np.maximum(cv2.blur(grey**2, (9, 9)) - cv2.blur(grey, (9, 9)) ** 2, 0))
    return (np.maximum(b, g) - r > 14) & (rough < 7)


def tidy(mask, cells):
    mask = ndimage.binary_opening(ndimage.binary_closing(mask, iterations=2), iterations=2)
    label, _ = ndimage.label(mask)
    big = np.bincount(label.ravel()) > cells
    big[0] = False
    mask = big[label]
    label, _ = ndimage.label(~mask)
    big = np.bincount(label.ravel()) > cells / 6
    big[0] = False
    return ~big[label]


tone = None
for name, px, cells in (("far", 4096, 60), ("outer", 6144, 60), ("inner", 8192, 900)):
    ring = place / name
    if not (ring / "about.json").exists():
        continue
    about = json.loads((ring / "about.json").read_text())
    metres = about["km"] * 1000
    photo, missing = fill_black(cv2.resize(mosaic(ring, about), (px, px), interpolation=cv2.INTER_AREA if px < 6000 else cv2.INTER_LANCZOS4))
    grid = np.load(ring / "grid.npz") if (ring / "grid.npz").exists() else None
    if grid is None:
        n = 1000
        water = watery(photo) | missing
        water = tidy(cv2.resize(water.astype(np.uint8), (n, n), interpolation=cv2.INTER_AREA) > 0, cells)
        height, kind = np.where(water, 0, 2.5).astype(np.float32), np.zeros((n, n), np.uint8)
    else:
        top, ground, house, wet, hits = (grid[k] for k in ("top", "ground", "house", "wet", "hits"))
        n = len(top)
        cell = float(grid["cell"])
        seen = ndimage.binary_closing(hits > 0, iterations=max(2, round(30 / cell)))
        blue = cv2.resize((watery(photo) | missing).astype(np.uint8), (n, n), interpolation=cv2.INTER_NEAREST) > 0
        low = top < 0.75
        sea = np.zeros((n, n), bool)
        if tone is not None:
            km, _, wider = tone
            a = round(len(wider) * (0.5 - about["km"] / km / 2))
            sea = cv2.resize(ndimage.binary_erosion(wider, iterations=2)[a:len(wider) - a, a:len(wider) - a].astype(np.uint8), (n, n), interpolation=cv2.INTER_NEAREST) > 0
        water = tidy((sea & (low | ~seen)) | (wet & low) | ((hits == 0) & (blue | low) & seen) | ((cell > 3) & blue & (top < 1)) | (~seen & blue), cells)
        kind = ((house > 0.35) & (top - ground > 2.2) & ~water).astype(np.uint8)
        kind = ndimage.median_filter(kind, 3)
        flat = ndimage.median_filter(top, 3)
        if cell < 3:
            flat = np.where(kind > 0, flat, np.minimum(flat, cv2.morphologyEx(flat, cv2.MORPH_OPEN, np.ones((4, 4)))))
            flat = np.where(ndimage.binary_dilation(kind > 0), flat, cv2.GaussianBlur(flat, (0, 0), 0.8))
        lo, hi = ndimage.minimum_filter(flat, 3), ndimage.maximum_filter(flat, 3)
        step = hi - lo > 2.5
        height = np.where(step, np.where(flat - lo < hi - flat, lo, hi), flat)
        height = np.where(~seen, 2.0, height)
        height = np.where(water, 0, np.maximum(height, 0.6)).astype(np.float32)
    if tone is not None:
        km, base, _ = tone
        a = round(len(base) * (0.5 - about["km"] / km / 2))
        part = cv2.resize(base[a:len(base) - a, a:len(base) - a], (512, 512), interpolation=cv2.INTER_AREA).astype(np.float32)
        mine = cv2.resize(photo, (512, 512), interpolation=cv2.INTER_AREA).astype(np.float32)
        sea = cv2.resize(water.astype(np.float32), (512, 512), interpolation=cv2.INTER_AREA)
        gain = np.empty_like(part)
        for side in (sea > 0.6, sea < 0.4):
            ratio = (smooth(part, side, 40) + 4) / (smooth(mine, side, 40) + 4)
            gain[side] = ratio[side]
        rest = (sea >= 0.4) & (sea <= 0.6)
        gain[rest] = 1
        gain = cv2.GaussianBlur(gain, (0, 0), 3)
        photo = (photo.astype(np.float32) * cv2.resize(gain, (px, px), interpolation=cv2.INTER_LINEAR)).clip(0, 255).astype(np.uint8)
        calm = cv2.resize(part, (px, px), interpolation=cv2.INTER_CUBIC)
        wide = cv2.resize(cv2.GaussianBlur(ndimage.binary_erosion(water, iterations=max(1, round(4 / (metres / n)))).astype(np.float32), (0, 0), 2), (px, px))[..., None]
        photo = (photo * (1 - wide) + (0.25 * photo + 0.75 * calm) * wide).clip(0, 255).astype(np.uint8)
    tone = (about["km"], photo, water)
    alpha = cv2.GaussianBlur(cv2.resize((~water).astype(np.uint8) * 255, (px, px), interpolation=cv2.INTER_LINEAR), (0, 0), 1)
    alpha = (128 + alpha.astype(np.float32) * 127 / 255).astype(np.uint8)
    half = px // 2
    parts = [(0, 0, "")] if name != "inner" else [(i, j, f"-{j}{i}") for j in (0, 1) for i in (0, 1)]
    for i, j, tag in parts:
        cut = np.s_[:, :] if not tag else np.s_[j * half:(j + 1) * half, i * half:(i + 1) * half]
        Image.fromarray(np.dstack([photo[cut][..., ::-1], alpha[cut]])).save(out / f"{name}{tag}.webp", quality=86, method=5, exact=True)
    height.tofile(ring / f"{name}.bin")
    kind.astype(np.uint8).tofile(ring / f"{name}.kind")
    (ring / f"{name}.json").write_text(json.dumps(dict(n=n, metres=metres)))
    print(name, photo.shape, "grid", n, "water", round(float(water.mean()), 3), "buildings", round(float(kind.mean()), 3), flush=True)
