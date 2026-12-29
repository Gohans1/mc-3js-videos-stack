"""Laser points to height maps: python grid.py <folder> --lon --lat --km --cell 1
Writes <folder>/grid.npz: top (first returns), ground (bare earth), house (0-1, share of points classed as building), wet (laser says water)."""
import argparse, json, math
from pathlib import Path

import cv2
import laspy
import numpy as np
from scipy import ndimage

a = argparse.ArgumentParser()
a.add_argument("folder", type=Path)
a.add_argument("--lon", type=float, required=True)
a.add_argument("--lat", type=float, required=True)
a.add_argument("--km", type=float, required=True)
a.add_argument("--cell", type=float, default=1)
o = a.parse_args()
R = 6378137
stretch = 1 / math.cos(math.radians(o.lat))
half = o.km * 500
cx, cy = math.radians(o.lon) * R, math.log(math.tan(math.pi / 4 + math.radians(o.lat) / 2)) * R
n = round(o.km * 1000 / o.cell)
size = n * n
top = np.full(size, -1e9, np.float32)
low = np.full(size, 1e9, np.float32)
hits, houses, waters = (np.zeros(size, np.float32) for _ in range(3))
classes = {}
files = sorted((o.folder / "lidar").glob("*.laz"))
for k, f in enumerate(files):
    las = laspy.read(f)
    x = ((np.asarray(las.x) - cx) / stretch + half) / o.cell
    y = (half - (np.asarray(las.y) - cy) / stretch) / o.cell
    z = np.asarray(las.z, np.float32)
    c = np.asarray(las.classification)
    first = np.asarray(las.return_number) == 1
    for v, count in zip(*np.unique(c, return_counts=True)):
        classes[int(v)] = classes.get(int(v), 0) + int(count)
    ok = (x >= 0) & (x < n) & (y >= 0) & (y < n) & ~np.isin(c, (7, 18)) & (z > -20) & (z < 250)
    i = (y[ok].astype(np.int64) * n + x[ok].astype(np.int64))
    z, c, first = z[ok], c[ok], first[ok]
    np.maximum.at(top, i[first], z[first])
    g = c == 2
    np.minimum.at(low, i[g], z[g])
    np.add.at(hits, i, 1)
    np.add.at(houses, i[c == 6], 1)
    np.add.at(waters, i[c == 9], 1)
    if k % 100 == 0:
        print(k, "/", len(files), flush=True)
print("classes", classes)


def fill(m, missing):
    near = ndimage.distance_transform_edt(missing, return_distances=False, return_indices=True)
    return m[tuple(near)]


top, low, hits, houses, waters = (m.reshape(n, n) for m in (top, low, hits, houses, waters))
print("cells without a first return", float((top < -1e8).mean()), "without ground", float((low > 1e8).mean()))
top = fill(top, top < -1e8)
ground = cv2.GaussianBlur(fill(low, low > 1e8), (0, 0), 3 / o.cell + 0.8)
np.savez(o.folder / "grid.npz", top=top, ground=ground, house=houses / np.maximum(hits, 1), wet=(waters > 0), hits=hits, cell=o.cell)
print("height percentiles", np.percentile(top, [0, 1, 25, 50, 75, 95, 99, 99.9, 100]))
view = np.clip((top - ground) / 40, 0, 1)
cv2.imwrite(str(o.folder / "grid.png"), (np.dstack([view, houses / np.maximum(hits, 1), (waters > 0)]) * 255).astype(np.uint8))
