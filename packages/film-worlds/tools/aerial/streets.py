"""Street lights and routes for traffic from US Census TIGER roads (public domain): python streets.py <place folder> <out folder>
Reads <place>/roads/*.json (EPSG:3857 features with MTFCC) and the outer and inner grids.
Writes <ring>-night.webp (light on the ground), lamps.bin (int16 x y z in half metres, kind) and routes.json (metres)."""
import json, math, sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

place, out = Path(sys.argv[1]), Path(sys.argv[2])
Image.MAX_IMAGE_PIXELS = None
R = 6378137
rng = np.random.default_rng(7)
about = json.loads((place / "outer" / "about.json").read_text())
cx = math.radians(about["lon"]) * R
cy = math.log(math.tan(math.pi / 4 + math.radians(about["lat"]) / 2)) * R
grids = []
for ring in ("inner", "outer"):
    if (place / ring / "grid.npz").exists():
        g = np.load(place / ring / "grid.npz")
        k = max(3, round(5 / float(g["cell"])) | 1)
        grids.append((float(g["cell"]), cv2.erode(cv2.medianBlur(g["top"], 5 if k > 3 else 3), np.ones((k, k)))))


def height(x, z):
    for cell, top in grids:
        n = len(top)
        i, j = int(x / cell + n / 2), int(z / cell + n / 2)
        if 0 <= i < n and 0 <= j < n:
            return float(np.clip(top[j, i], 0.6, 40))
    return 2.5


roads = {}
for f in sorted((place / "roads").glob("r_*.json")):
    for feature in json.loads(f.read_text())["features"]:
        for path in feature["geometry"]["paths"]:
            p = np.array(path)
            p = np.stack([(p[:, 0] - cx) / about["stretch"], (cy - p[:, 1]) / about["stretch"]], 1)
            roads[(feature["attributes"]["MTFCC"], tuple(p[0].round()), tuple(p[-1].round()))] = p

lamps = []
routes = []
for (kind, *_), p in roads.items():
    steps = np.hypot(*np.diff(p, axis=0).T)
    along = np.concatenate([[0], np.cumsum(steps)])
    if along[-1] < 5:
        continue
    big = kind in ("S1100", "S1200")
    gap = 42 if big else 58
    warm = rng.random() < 0.25
    for n, s in enumerate(np.arange(gap / 2, along[-1], gap)):
        i = min(np.searchsorted(along, s) - 1, len(steps) - 1)
        d = (p[i + 1] - p[i]) / max(steps[i], 1e-6)
        at = p[i] + d * (s - along[i])
        for side in (-1, 1) if big else ((-1) ** n,):
            x, z = at + np.array([-d[1], d[0]]) * side * (11 if big else 5.5)
            if max(abs(x), abs(z)) < 11990:
                lamps.append((x, height(x, z) + (11 if big else 8), z, 2 if big else int(warm)))
    if along[-1] > 250 and (big or np.abs(p).max() < 2300):
        dense = np.arange(0, along[-1], 25)
        q = np.stack([np.interp(dense, along, p[:, 0]), np.interp(dense, along, p[:, 1])], 1)
        if np.abs(q).max() < 8000:
            routes.append(dict(kind=2 if big else 1, at=[[round(float(x), 1), round(height(x, z), 1), round(float(z), 1)] for x, z in q]))

a = np.array(lamps, np.float32)
np.round(a * [2, 2, 2, 1]).astype("<i2").tofile(out / "lamps.bin")
(out / "routes.json").write_text(json.dumps(routes, separators=(",", ":")))
print("lamps", len(a), "routes", len(routes), "km", round(sum(len(r["at"]) for r in routes) * 0.025))

TINT = np.array([[1, 0.93, 0.82], [1, 0.62, 0.26], [1, 0.9, 0.76]], np.float32)
for ring, metres, px, spread in (("inner", 4800, 4096, 11), ("outer", 24000, 4096, 13), ("far", 100000, 2048, 40)):
    if not (place / ring / f"{ring}.kind").exists():
        continue
    light = np.zeros((px, px, 3), np.float32)
    step = metres / px
    if ring == "far":
        picture = cv2.resize(cv2.imread(str(out / "far.webp"), cv2.IMREAD_UNCHANGED), (px, px), interpolation=cv2.INTER_AREA).astype(np.float32)
        land = np.clip((picture[..., 3] - 128) / 127, 0, 1)
        grey = picture[..., :3].mean(2)
        dull = 1 - np.clip((picture[..., :3].max(2) - picture[..., :3].min(2)) / np.maximum(grey, 1) * 2.2, 0, 1)
        built = np.clip(cv2.GaussianBlur((grey / 255 * dull * land > 0.3).astype(np.float32), (0, 0), 12) * 1.7 - 0.12, 0, 1)
        dots = (rng.random((px, px)) < 0.2 * built).astype(np.float32) * rng.gamma(1.5, 0.6, (px, px)).astype(np.float32)
        warm = (rng.random((px, px)) < 0.4)[..., None]
        light += dots[..., None] * np.where(warm, TINT[1], TINT[0]) * land[..., None]
    else:
        i, j = ((a[:, 0] / metres + 0.5) * px).astype(int), ((a[:, 2] / metres + 0.5) * px).astype(int)
        ok = (i >= 0) & (i < px) & (j >= 0) & (j < px)
        np.add.at(light, (j[ok], i[ok]), TINT[a[ok, 3].astype(int)] * np.where(a[ok, 3] == 2, 1.5, 1)[:, None])
        n = json.loads((place / ring / f"{ring}.json").read_text())["n"]
        built = cv2.resize(np.fromfile(place / ring / f"{ring}.kind", np.uint8).reshape(n, n).astype(np.float32), (px, px), interpolation=cv2.INTER_AREA)
        porch = (rng.random((px, px)) < 0.004 * step * step * built).astype(np.float32)
        light += porch[..., None] * np.array([1, 0.74, 0.44], np.float32) * 0.35
        sigma = spread / step
        light = cv2.GaussianBlur(light, (0, 0), max(0.6, sigma)) * 2 * math.pi * max(0.6, sigma) ** 2 * 0.55
    picture = (np.clip(light, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)
    Image.fromarray(picture).save(out / f"{ring}-night.webp", quality=84, method=5)
    print(ring, "night", round(float(light.mean()), 4), "clipped", round(float((light.max(2) > 1).mean()), 4))
