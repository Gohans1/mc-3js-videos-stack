import { expect, test } from "bun:test";

import { Euler, PerspectiveCamera, Quaternion, Vector3 } from "three";

import DATA from "../data/shakify.json";
import { handheld, SHAKES } from "../src/handheld";
import {
  blurPx,
  dofParams,
  dollyZoom,
  fovOf,
  frameSubject,
  hfovOf,
  mmOf,
  nearestPrime,
  shotSize,
} from "../src/lens";
import { inSafe } from "../src/safe";

const A = 16 / 9;
type Cam = { p: number[]; l: number[]; fov: number; roll?: number };
const threeCam = (c: Cam) => {
  const k = new PerspectiveCamera(c.fov, A, 0.05, 100);
  k.position.set(...(c.p as [number, number, number]));
  k.up.set(0, 1, 0);
  k.lookAt(new Vector3(...(c.l as [number, number, number])));
  k.rotateZ(((c.roll ?? 0) * Math.PI) / 180);
  k.updateMatrixWorld();
  k.updateProjectionMatrix();
  return k;
};

test("lens: full-frame mm matches Three focalLength and dollyZoom preserves screen size", () => {
  expect(hfovOf(fovOf(50, A), A)).toBeCloseTo(39.6, 1);
  expect(mmOf(fovOf(85, A), A)).toBeCloseTo(85, 9);
  const k = new PerspectiveCamera(50, A);
  k.filmGauge = 36;
  k.setFocalLength(35);
  expect(k.fov).toBeCloseTo(fovOf(35, A), 9);
  expect(nearestPrime(30)).toBe(35);

  const f0 = fovOf(35, A),
    f1 = fovOf(85, A),
    d0 = 3,
    d1 = dollyZoom(d0, f0, f1);
  const size = (d: number, fov: number) =>
    new Vector3(0, 0.5, 0).project(threeCam({ p: [0, 0, d], l: [0, 0, 0], fov })).y;
  expect(size(d1, f1)).toBeCloseTo(size(d0, f0), 9);
});

test("lens: blurPx, frameSubject projection/thirds/headroom, and shotSize errors", () => {
  expect(blurPx({ mm: 50, fstop: 2, focus: 2, dist: 2 })).toBeCloseTo(0, 9);
  expect(blurPx({ mm: 50, fstop: 2, focus: 2, dist: 100 })).toBeCloseTo(33.5, 0);
  expect(blurPx({ mm: 50, fstop: 0, focus: 2, dist: 5 })).toBe(0);

  const f = frameSubject([1, 1.5, 2], {
    size: 0.5,
    height: 1.8,
    mm: 50,
    aspect: A,
    yaw: 25,
    pitch: 10,
    headroom: 0.1,
    thirdX: -1 / 3,
  });
  const projected = new Vector3(1, 1.5, 2).project(threeCam({ p: f.p, l: f.l, fov: f.fov }));
  expect(projected.x).toBeCloseTo(-1 / 3, 4);
  expect(projected.y).toBeCloseTo(-0.2, 4);

  expect(() => shotSize("MLS" as unknown as Parameters<typeof shotSize>[0])).toThrow(/shotSize/);
  expect(() => shotSize("MCU", { height: 0 })).toThrow(/shotSize/);
  expect(inSafe([100, 900, 1800, 1000], 1920, 1080)).toBe(true);
  expect(inSafe([90, 900, 1800, 1000], 1920, 1080)).toBe(false);
});

const sharpDepth = (p: ReturnType<typeof dofParams>) => {
  let lo = 0,
    hi = p.focusRange;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    const x = Math.min(1, mid / p.focusRange);
    if (Math.min(1, x * x * (3 - 2 * x) * p.bokehScale) < 1) lo = mid;
    else hi = mid;
  }
  return lo;
};

test("lens: dofParams maps thin-lens mm, fstop, widthPx, and aspect ratio cleanly", () => {
  expect(dofParams({ mm: 50, fstop: 0, focus: 3 })).toEqual({
    focusDistance: 3,
    focusRange: 0,
    bokehScale: 0,
  });
  const tele = dofParams({ mm: 85, fstop: 1.8, focus: 2.5 });
  const wide = dofParams({ mm: 24, fstop: 1.8, focus: 2.5 });
  const stopped = dofParams({ mm: 85, fstop: 11, focus: 2.5 });
  expect(sharpDepth(tele)).toBeLessThan(sharpDepth(wide));
  expect(tele.bokehScale).toBeGreaterThan(wide.bokehScale);
  expect(tele.bokehScale).toBeGreaterThan(stopped.bokehScale);

  const hd = dofParams({ mm: 50, fstop: 2, focus: 2.5, widthPx: 1280 });
  const qhd = dofParams({ mm: 50, fstop: 2, focus: 2.5, widthPx: 2560 });
  expect(qhd.bokehScale / hd.bokehScale).toBeCloseTo(2, 6);

  const landscape = dofParams({ mm: 50, fstop: 2, focus: 2.5, widthPx: 1920, heightPx: 1080 });
  const shorts = dofParams({ mm: 50, fstop: 2, focus: 2.5, widthPx: 1080, heightPx: 1920 });
  expect(shorts.bokehScale / landscape.bokehScale).toBeCloseTo(1080 / 1920, 6);
});

test("handheld: loops, is centred, and matches Blender ZYX quaternion order", () => {
  for (const name of SHAKES) {
    const h = handheld(name),
      n = (DATA[name] as { rotation_euler0: number[] }).rotation_euler0.length;
    expect(h(0.37).rot[1]).toBeCloseTo(h(0.37 + n / 24).rot[1], 9);
    let sum = 0;
    for (let i = 0; i < n; i++) sum += h(i / 24).rot[0];
    expect(Math.abs(sum / n)).toBeLessThan(1e-9);
    const [rx, ry, rz] = h(1.234).rot.map((d) => (d * Math.PI) / 180);
    const q = new Quaternion().setFromEuler(new Euler(rx, ry, rz, "ZYX"));
    const mine = h(1.234).quat;
    expect(Math.abs(mine[0] * q.x + mine[1] * q.y + mine[2] * q.z + mine[3] * q.w)).toBeCloseTo(
      1,
      12,
    );
  }
  expect(handheld("THE_ZEEK_2D")(3).pos).toEqual([0, 0, 0]);
  expect(handheld("HANDYCAM_RUN", { amount: 0 })(3).rot.every((x) => x === 0)).toBe(true);
});
