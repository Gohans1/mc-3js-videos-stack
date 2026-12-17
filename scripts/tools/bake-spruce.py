"""Lays photographed fir sprigs (Poly Haven fir_tree_01 twig maps, CC0) into whole branches.

python scripts/tools/bake-spruce.py <folder with twig_diff.jpg, twig_alpha.png, twig_nor_gl.png> [out_dir]
"""
import math, random, sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

SRC = Path(sys.argv[1])
OUT = Path(sys.argv[2]) if len(sys.argv) > 2 else Path("assets/public/textures/spruce-branch")
SIZE = 2048
SPRIGS = [(211, 218, 130, 30, 300, 222), (566, 258, 455, 25, 660, 262), (338, 543, 212, 278, 452, 546), (553, 581, 440, 312, 672, 584), (391, 160, 376, 66, 412, 162)]
load = lambda f, m: np.asarray(Image.open(SRC / f).convert(m).resize((SIZE, SIZE), 1), np.float32) / 255
diff, alpha, normal = load("twig_diff.jpg", "RGB"), load("twig_alpha.png", "L"), load("twig_nor_gl.png", "RGB") * 2 - 1
K = SIZE / 700
sprigs = []
for rx, ry, *box in SPRIGS:
    x0, y0, x1, y1 = (round(v * K) for v in box)
    a = alpha[y0:y1, x0:x1]
    parts, _ = ndimage.label(ndimage.binary_dilation(a > 0.2, iterations=5))
    a = a * (parts == np.argmax(np.bincount(parts[parts > 0])))
    cut = np.dstack([diff[y0:y1, x0:x1] * a[..., None], a, normal[y0:y1, x0:x1]])
    sprigs.append((cut, rx * K - x0, ry * K - y0, (ry - box[1]) * K))

rnd = random.Random(4)
colour = np.zeros((SIZE, SIZE, 3), np.float32)
cover = np.zeros((SIZE, SIZE), np.float32)
bumps = np.zeros((SIZE, SIZE, 3), np.float32)
bumps[..., 2] = 1


def stamp(which, x, y, way, long, light, flip=False, clip=(0, SIZE)):
    """a sprig with its foot at x, y growing along `way` (0 right, pi/2 down the picture)"""
    cut, fx, fy, tall = sprigs[which]
    s = long / tall
    reach = int(long * 1.15) + 4
    x0, x1 = max(0, int(x - reach)), min(SIZE, int(x + reach))
    y0, y1 = max(clip[0], int(y - reach)), min(clip[1], int(y + reach))
    if x1 <= x0 or y1 <= y0:
        return
    gx, gy = np.meshgrid(np.arange(x0, x1) - x, np.arange(y0, y1) - y)
    c, n = math.cos(way), math.sin(way)
    along, across = (gx * c + gy * n) / s, (-gx * n + gy * c) / s * (-1 if flip else 1)
    u, v = fx + across, fy - along
    h, w = cut.shape[:2]
    ok = (u >= 0) & (u < w - 1) & (v >= 0) & (v < h - 1)
    u, v = np.where(ok, u, 0), np.where(ok, v, 0)
    i, j = u.astype(int), v.astype(int)
    a, b = (u - i)[..., None], (v - j)[..., None]
    px = (cut[j, i] * (1 - a) + cut[j, i + 1] * a) * (1 - b) + (cut[j + 1, i] * (1 - a) + cut[j + 1, i + 1] * a) * b
    px = px * ok[..., None]
    k = np.clip(px[..., 3] * 1.25, 0, 1)
    part = (slice(y0, y1), slice(x0, x1))
    colour[part] = colour[part] * (1 - k[..., None]) + px[..., :3] * light
    cover[part] = cover[part] * (1 - k) + k
    nx, ny = px[..., 4] * (-1 if flip else 1), px[..., 5]
    turned = np.dstack([ny * c - nx * n, -ny * n - nx * c, np.maximum(px[..., 6], 0.2)])
    bumps[part] = bumps[part] * (1 - k[..., None]) + turned * k[..., None]


def wood(x, y, way, long, thick, clip):
    for i in range(int(long)):
        u = i / long
        r = thick * (1 - 0.8 * u)
        px, py = x + math.cos(way) * i, y + math.sin(way) * i
        for k in range(-int(r), int(r) + 1):
            qx, qy = int(px - math.sin(way) * k), int(py + math.cos(way) * k)
            if 0 <= qx < SIZE and clip[0] <= qy < clip[1]:
                shade = 0.55 + 0.45 * (1 - abs(k) / (r + 1))
                colour[qy, qx] = np.array([0.23, 0.17, 0.115]) * shade
                cover[qy, qx] = 1


def shoot(x, y, way, long, light, clip):
    step = 88
    n = max(1, round(long / step))
    wood(x, y, way, long * 0.9, 3.2, clip)
    for i in range(n):
        d = long * i / n
        px, py = x + math.cos(way) * d, y + math.sin(way) * d
        for side in (-1, 1):
            if i:
                stamp(rnd.choice([0, 1, 4]), px, py, way + side * rnd.uniform(0.5, 0.85), rnd.uniform(95, 150) * (1 - 0.35 * i / n), light * rnd.uniform(0.8, 1), rnd.random() < 0.5, clip)
        stamp(rnd.choice([0, 1, 3]), px, py, way + rnd.uniform(-0.08, 0.08), rnd.uniform(150, 190), light * rnd.uniform(0.88, 1.05), rnd.random() < 0.5, clip)


def branch(top, tall):
    clip = (top, top + tall)
    mid = top + tall / 2
    for layer, light in ((0, 0.55), (1, 1.0)):
        n = 11
        for i in range(n):
            u = (i + (0.5 if layer == 0 else 0)) / n
            x = 40 + u * 1600
            long = tall * 0.5 * (0.5 + 0.5 * math.sin(math.pi * min(1, 0.2 + u * 0.75))) * rnd.uniform(0.82, 1.05) * (1 - 0.35 * u)
            for side in (-1, 1):
                shoot(x, mid, side * rnd.uniform(0.82, 1.02), long, light * rnd.uniform(0.85, 1), clip)
    wood(0, mid, 0, 1800, 9, clip)
    for i in range(13):
        x = 120 + i * 130
        stamp(rnd.choice([1, 3, 2]), x, mid, rnd.uniform(-0.16, 0.16), rnd.uniform(200, 260), rnd.uniform(0.9, 1.08), rnd.random() < 0.5, clip)


branch(0, 800)
branch(800, 800)
for i in range(4):
    x = 256 + i * 512
    clip = (1600, SIZE)
    for d, long in ((0, 190), (90, 190), (190, 230)):
        stamp(rnd.choice([1, 2, 3]), x + rnd.uniform(-4, 4), 1606 + d, math.pi / 2 + rnd.uniform(-0.1, 0.1), long, rnd.uniform(0.85, 1.05), rnd.random() < 0.5, clip)

solid = cover > 0.02
tint = np.where(solid[..., None], colour / np.maximum(cover, 0.02)[..., None], 0)
fill = np.array([0.16, 0.2, 0.1], np.float32)
tint = np.where(solid[..., None], tint, fill)
OUT.mkdir(parents=True, exist_ok=True)
rgba = np.dstack([np.clip(tint, 0, 1), np.clip(cover, 0, 1)])
Image.fromarray((rgba * 255).astype(np.uint8), "RGBA").save(OUT / "spruce_branch.png", optimize=True)
length = np.linalg.norm(bumps, axis=2, keepdims=True)
Image.fromarray(((bumps / length * 0.5 + 0.5) * 255).astype(np.uint8)).save(OUT / "spruce_branch_nor.jpg", quality=90)
