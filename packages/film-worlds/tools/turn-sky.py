"""Turns a sky picture so that its sun stands at a chosen compass angle and clips the sun disc, which the bake adds back as a sharp lamp.
Usage: python turn-sky.py in.hdr out.hdr <azimuth degrees, atan2(z, x) in three.js axes> [clip] [width]"""
import math
import sys

import cv2
import numpy as np

src, out, azimuth = sys.argv[1], sys.argv[2], float(sys.argv[3])
clip = float(sys.argv[4]) if len(sys.argv) > 4 else 0
image = cv2.imread(src, cv2.IMREAD_UNCHANGED).astype(np.float32)
if len(sys.argv) > 5:
    w = int(sys.argv[5])
    image = cv2.resize(image, (w, w // 2), interpolation=cv2.INTER_AREA)
h, w = image.shape[:2]
light = image @ np.array([0.0722, 0.7152, 0.2126], np.float32)
bright = light >= np.partition(light.ravel(), -max(8, h * w // 60000))[-max(8, h * w // 60000)]
ys, xs = np.nonzero(bright)
weight = light[bright]
angle = math.atan2((np.sin(xs / w * 2 * np.pi) * weight).sum(), (np.cos(xs / w * 2 * np.pi) * weight).sum())
column = angle / (2 * math.pi) * w
wanted = (azimuth / 360 + 0.5) % 1 * w
image = np.roll(image, round(wanted - column), axis=1)
elevation = 90 - (ys * weight).sum() / weight.sum() / h * 180
if clip:
    image *= np.minimum(1, clip / np.maximum(image.max(axis=2), 1e-6))[..., None]
cv2.imwrite(out, image)
print(f"{out}: sun elevation {elevation:.1f}, mean {np.average(image.mean(axis=2), weights=np.repeat(np.sin((np.arange(h) + 0.5) / h * np.pi)[:, None], w, 1)):.3f}, brightest {light.max():.0f}")
