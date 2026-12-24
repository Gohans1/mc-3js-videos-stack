"""Draws the sky seen from an airliner at cruise height: clear air above, a deck of cloud 6 km below, haze at the horizon.
Usage: python cruise-sky.py out.hdr day|sunset|night [width]. The sun disc is left out; the area adds it as a sharp lamp."""
import sys

import cv2
import numpy as np

out, mood = sys.argv[1], sys.argv[2]
w = int(sys.argv[3]) if len(sys.argv) > 3 else 4096
h = w // 2
SUN = {"day": (-0.62, 0.56, 0.55), "sunset": (-0.93, 0.07, -0.36), "night": (-0.5, 0.6, -0.6)}[mood]
LOOK = {
    # zenith, horizon, sunward glow, cloud lit, cloud shade, ground through gaps
    "day": ((0.07, 0.2, 0.62), (0.72, 0.95, 1.22), (1.3, 1.25, 1.15), (1.75, 1.72, 1.66), (0.72, 0.84, 1.02), (0.13, 0.21, 0.3)),
    "sunset": ((0.05, 0.1, 0.26), (0.95, 0.5, 0.24), (2.6, 1.05, 0.3), (0.95, 0.52, 0.36), (0.17, 0.17, 0.27), (0.05, 0.06, 0.1)),
    "night": ((0.0016, 0.0024, 0.0055), (0.005, 0.0065, 0.011), (0.005, 0.006, 0.009), (0.013, 0.016, 0.024), (0.0035, 0.0045, 0.008), (0.0012, 0.0015, 0.003)),
}[mood]
zenith, horizon, glow, lit, shade, ground = (np.array(c, np.float32) for c in LOOK)
sun = np.array(SUN) / np.linalg.norm(SUN)

# Same picture layout as three.js: u = atan2(z, x) / 2pi + 0.5, top row looks up.
u = (np.arange(w) + 0.5) / w
v = (np.arange(h) + 0.5) / h
az, el = np.meshgrid((u - 0.5) * 2 * np.pi, (0.5 - v) * np.pi)
d = np.stack([np.cos(el) * np.cos(az), np.sin(el), np.cos(el) * np.sin(az)], -1).astype(np.float32)


def value(x, y, seed):
    xi, yi = np.floor(x).astype(np.int64), np.floor(y).astype(np.int64)
    fx, fy = (x - xi).astype(np.float32), (y - yi).astype(np.float32)
    fx, fy = fx**3 * (fx * (fx * 6 - 15) + 10), fy**3 * (fy * (fy * 6 - 15) + 10)

    def corner(a, b):
        n = (a * 374761393 + b * 668265263 + seed * 1274126177) & 0xFFFFFFFF
        n = ((n ^ (n >> 13)) * 1274126177) & 0xFFFFFFFF
        return ((n ^ (n >> 16)) & 0xFFFF).astype(np.float32) / 65535

    return (corner(xi, yi) * (1 - fx) + corner(xi + 1, yi) * fx) * (1 - fy) + (corner(xi, yi + 1) * (1 - fx) + corner(xi + 1, yi + 1) * fx) * fy


def puffs(x, y, seed):
    """Rounded cells: 1 at a cell's middle, 0 where cells meet."""
    xi, yi = np.floor(x).astype(np.int64), np.floor(y).astype(np.int64)
    best = np.full(x.shape, 9, np.float32)
    for a in (-1, 0, 1):
        for b in (-1, 0, 1):
            n = ((xi + a) * 374761393 + (yi + b) * 668265263 + seed * 1274126177) & 0xFFFFFFFF
            n = ((n ^ (n >> 13)) * 1274126177) & 0xFFFFFFFF
            n ^= n >> 16
            cx, cy = xi + a + (n & 0xFF) / 255, yi + b + ((n >> 8) & 0xFF) / 255
            best = np.minimum(best, ((x - cx) ** 2 + (y - cy) ** 2).astype(np.float32))
    return np.clip(1 - best * 1.15, 0, 1)


def field(x, y, foot):
    """Height of the deck: broad banks, then smaller and smaller puffs; what is finer than a pixel's footprint fades to its mean."""
    x = x + (value(x / 2.2, y / 2.2, 11) - 0.5) * 1.1
    y = y + (value(x / 2.2 + 40, y / 2.2, 12) - 0.5) * 1.1
    total = 0.42 * value(x / 26, y / 26, 1) + 0.24 * value(x / 11, y / 11, 2)
    for i, (size, amount) in enumerate(((4.6, 0.2), (2.1, 0.12), (0.95, 0.075), (0.43, 0.042), (0.2, 0.024), (0.09, 0.012))):
        turn = 0.7 + i * 1.3
        c, s = np.cos(turn), np.sin(turn)
        keep = np.clip(size / (foot * 2.5) - 0.4, 0, 1)
        total = total + amount * (puffs((x * c - y * s) / size, (x * s + y * c) / size, i + 5) * keep + 0.55 * (1 - keep))
    return total


sky = d[..., 1:2]
up = np.clip(sky, 0, 1)
toward = np.clip(d @ sun.astype(np.float32), 0, 1)[..., None]
air = zenith + (horizon - zenith) * np.exp(-up * 7.5) + glow * (0.35 * toward**6 + 0.9 * toward**60) * np.exp(-up * 2.2)
rng = np.random.default_rng(3)
if mood == "night":
    stars = rng.random((h, w)) > 0.99965
    air += (stars * rng.random((h, w)) ** 5 * 0.35)[..., None] * np.clip(up * 6 - 0.4, 0, 1)

down = np.maximum(-d[..., 1], 1e-4)
reach = 6.0 / down
x, y = d[..., 0] * reach, d[..., 2] * reach
foot = reach / down * (np.pi / h)
near = reach < 900
picture = air.copy()
i = np.nonzero(near & (d[..., 1] < 0))
px, py, f = x[i], y[i], foot[i]
height = field(px, py, f)
step = 0.12 + f
flat = sun[[0, 2]] / np.linalg.norm(sun[[0, 2]])
ahead = field(px + flat[0] * step, py + flat[1] * step, f)
slope = np.clip((height - ahead) / step * (1.7 if mood == "day" else 2.4) + 0.62, 0, 1.25)[..., None]
cover = np.clip((height - 0.46) / 0.1, 0, 1)[..., None]
cover = cover * cover * (3 - 2 * cover)
tall = np.clip((height - 0.5) / 0.3, 0, 1)[..., None]
deck = shade + (lit - shade) * slope * (0.55 + 0.45 * tall)
colour = ground * (1 - cover) + deck * cover
haze = np.exp(-(reach[i] / (75 if mood == "day" else 55)))[..., None]
edge = horizon + glow * (0.35 * toward[i] ** 6 + 0.9 * toward[i] ** 60)
picture[i] = colour * haze + edge * (1 - haze)
# Soften the last degree where the deck meets the sky.
cv2.imwrite(out, picture[..., ::-1].astype(np.float32))
weight = np.cos(el)
print(f"{out}: {w}x{h}, mean {np.average(picture.mean(-1), weights=weight):.3f}, sun to {np.round(sun, 3).tolist()}")
