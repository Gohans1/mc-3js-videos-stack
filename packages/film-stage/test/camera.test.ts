import { expect, test } from "bun:test";

import { fovOf, mmOf } from "film-kit/lens";
import * as THREE from "three";

import {
  applyCameraFeel,
  cameraAt,
  cameraKeyOptics,
  cameraMotionSpans,
  cameraTrackOptions,
  EASES,
  inView,
  onScreenRanges,
  resolveFocusDistance,
} from "../src/camera";
import { matchedSpanEase } from "../src/camera-pace";

const dt = 0.0001;

function expectContinuousVec(atFn: (t: number) => THREE.Vector3, joinT: number, maxDelta = 0.05) {
  const b = atFn(joinT - dt);
  const a = atFn(joinT);
  const c = atFn(joinT + dt);
  const arriving = a.clone().sub(b).divideScalar(dt);
  const leaving = c.clone().sub(a).divideScalar(dt);
  expect(arriving.length()).toBeGreaterThan(1);
  expect(arriving.distanceTo(leaving)).toBeLessThan(maxDelta);
}

const k = (t: number, p: unknown, l: unknown, extra: Record<string, unknown> = {}) =>
  ({
    t,
    p,
    l,
    wave: 0,
    ...extra,
  }) as never;

test("matched camera keys preserve C1/C2 motion across eases, curved joins, and stops at corners", () => {
  const track = [
    k(0, [0, 0, 5], [0, 0, 0]),
    k(1, [10, 0, 5], [3, 0, 0], { motion: "linear", ease: "linear", matchSpeed: true }),
    k(3, [28, 0, 5], [12, 0, 0], {
      ease: "smooth",
      easeChannels: { aim: [0.48, 0.04, 0.7, 0.96] },
    }),
    k(4, [34, 0, 5], [16, 0, 0], { ease: "snapOut" }),
  ];
  const sample = (t: number) => cameraAt(t, track).base;
  for (const field of ["p", "l"] as const) {
    expectContinuousVec((t) => sample(t)[field], 1, 0.02);
    expect(sample(3)[field].toArray()).toEqual(
      [28, 0, 5].map((v, i) => (field === "p" ? v : [12, 0, 0][i])),
    );
    const speedAt = (t: number) => (sample(t + dt)[field].x - sample(t - dt)[field].x) / (2 * dt);
    const accelAt = (t: number) => (speedAt(t + 1e-3) - speedAt(t - 1e-3)) / 2e-3;
    for (const spliceT of [2 / 3, 5 / 3])
      expect(Math.abs(accelAt(spliceT + 2e-3) - accelAt(spliceT - 2e-3))).toBeLessThan(0.15);
  }

  const curved = [
    k(0, [0, 2, 10], [0, 1, 0]),
    k(1, [5, 2, 5], [3, 1, 1], { motion: "linear", ease: "linear", matchSpeed: true }),
    k(2, [10, 2, 8], [7, 1, 0], { motion: "smooth", ease: "smooth" }),
  ];
  expectContinuousVec((t) => cameraAt(t, curved).base.p, 1, 0.03);
  expectContinuousVec((t) => cameraAt(t, curved).base.l, 1, 0.03);

  const corner = [
    k(0, [0, 0, 5], [0, 0, 0], { ease: "linear" }),
    k(1, [8, 0, 5], [0, 0, 0], { ease: "linear", motion: "linear", matchSpeed: true }),
    k(2, [8, 0, 9], [0, 0, 0], { ease: "linear", motion: "smooth" }),
  ];
  const atCorner = cameraAt(1, corner).base.p;
  expect(cameraAt(1 - dt, corner).base.p.distanceTo(atCorner) / dt).toBeLessThan(0.02);
  expect(cameraAt(1 + dt, corner).base.p.distanceTo(atCorner) / dt).toBeLessThan(0.02);
});

test("matchSpeed handles anticipate eases, asymmetric handles, orbit, rail, and preserves ease curves", () => {
  const ant = [
    k(0, [0, 0, 5], [0, 0, 0], { wave: 0.2 }),
    k(1, [8, 0, 5], [2, 0, 0], {
      wave: 0.6,
      motion: "linear",
      ease: "anticipate",
      matchSpeed: true,
    }),
    k(3, [20, 0, 5], [6, 0, 0], { wave: 1, motion: "linear", ease: "linear" }),
  ];
  expectContinuousVec((t) => cameraAt(t, ant).base.p, 1, 0.05);
  expect(cameraAt(0.05, ant).base.p.x).toBeLessThan(0);

  const asymHandles = [
    k(0, [0, 0, 5], [0, 0, 0]),
    k(1, [5, 0, 5], [0, 0, 0], {
      motion: "smooth",
      ease: "linear",
      matchSpeed: true,
      inHandle: [-4, 0, 0],
      outHandle: [0.3, 0, 0],
    }),
    k(2, [10, 0, 5], [0, 0, 0], { motion: "smooth", ease: "linear" }),
  ];
  expectContinuousVec((t) => cameraAt(t, asymHandles).base.p, 1, 0.15);

  const orbitChain = [
    k(0, [4, 0, 0], [0, 0, 0]),
    k(1, [0, 0, 4], [0, 0, 0], { motion: "orbit", ease: "linear", matchSpeed: true }),
    k(3, [-4, 0, 0], [0, 0, 0], { motion: "orbit", ease: "smooth" }),
  ];
  expectContinuousVec((t) => cameraAt(t, orbitChain).base.p, 1, 0.05);
  expect(cameraAt(2, orbitChain).base.p.length()).toBeCloseTo(4, 4);

  const rail: readonly [number, number, number][] = [
    [0, 0, 5],
    [3, 0, 2],
    [6, 0, 5],
    [9, 0, 2],
  ];
  const railKeys = [
    k(0, [0, 0, 5], [0, 0, 0], { railU: 0 }),
    k(1, [0, 0, 5], [0, 0, 0], { railU: 0.4, ease: "linear", matchSpeed: true }),
    k(3, [0, 0, 5], [0, 0, 0], { railU: 1, ease: "smooth" }),
  ];
  expectContinuousVec((t) => cameraAt(t, railKeys, { rail }).base.p, 1, 0.05);

  const curve = matchedSpanEase(EASES.inout, 5, 5);
  expect(curve(0)).toBe(0);
  expect(curve(1)).toBe(1);
  expect(Math.abs((curve(1e-5) - curve(0)) / 1e-5 - 5)).toBeLessThan(0.02);
  expect(Math.abs((curve(1) - curve(1 - 1e-5)) / 1e-5 - 5)).toBeLessThan(0.02);
});

test("scalar channels, focus pulls, handheld ramps, and holds obey matchSpeed and cameraMotionSpans", () => {
  const mono = [
    k(0, [0, 0, 5], [0, 0, 0], { fov: 60, roll: 0, fstop: 8, wave: 0.2 }),
    k(1, [10, 0, 5], [0, 0, 0], {
      fov: 45,
      roll: 0.2,
      fstop: 4,
      wave: 0.6,
      ease: "linear",
      matchSpeed: true,
    }),
    k(3, [30, 0, 5], [0, 0, 0], { fov: 20, roll: 0.6, fstop: 2, wave: 1.0, ease: "smooth" }),
  ];
  const b = cameraAt(1 - dt, mono),
    a = cameraAt(1, mono),
    c = cameraAt(1 + dt, mono);
  for (const [x, y, z] of [
    [b.fov, a.fov, c.fov],
    [b.base.roll, a.base.roll, c.base.roll],
    [b.fstop, a.fstop, c.fstop],
    [b.sample.wave, a.sample.wave, c.sample.wave],
  ]) {
    expect(Math.abs((y - x) / dt)).toBeGreaterThan(0.05);
    expect(Math.abs((y - x) / dt - (z - y) / dt)).toBeLessThan(0.05);
  }

  const focusHh = [
    k(0, [0, 0, 5], [0, 0, 0], {
      fstop: 2.8,
      focus: 2,
      handheld: { kind: "THE_CLOSEUP", amount: 0.2 },
    }),
    k(1, [0, 0, 5], [0, 0, 0], {
      fstop: 2.8,
      focus: 4,
      handheld: { kind: "THE_CLOSEUP", amount: 0.6 },
      ease: "linear",
      matchSpeed: true,
    }),
    k(3, [0, 0, 5], [0, 0, 0], {
      fstop: 2.8,
      focus: 12,
      handheld: { kind: "THE_CLOSEUP", amount: 1.4 },
      ease: "inout",
    }),
  ];
  const f = (t: number) =>
    resolveFocusDistance(cameraAt(t, focusHh).focus, new THREE.Vector3(), () => null).distance!;
  const hh = (t: number) => (cameraAt(t, focusHh).sample.handheld as { amount: number }).amount;
  expect(Math.abs((f(1) - f(1 - dt)) / dt - (f(1 + dt) - f(1)) / dt)).toBeLessThan(0.05);
  expect(Math.abs((hh(1) - hh(1 - dt)) / dt - (hh(1 + dt) - hh(1)) / dt)).toBeLessThan(0.02);

  const holdIn = [
    k(0, [0, 0, 5], [0, 0, 0]),
    k(1, [5, 0, 5], [0, 0, 0], { motion: "hold", matchSpeed: true }),
    k(2, [10, 0, 5], [0, 0, 0], { motion: "linear", ease: "linear" }),
  ];
  expect(cameraAt(1 + dt, holdIn).base.p.distanceTo(cameraAt(1, holdIn).base.p) / dt).toBeCloseTo(
    5,
    1,
  );

  const spans = cameraMotionSpans([
    k(0, [0, 0, 5], [0, 0, 0], { fov: 60 }),
    k(1, [5, 0, 5], [0, 0, 0], { fov: 60, ease: "linear" }),
    k(2, [5, 0, 5], [4, 0, 0], { fov: 60, ease: "linear" }),
    k(3, [5, 0, 5], [4, 0, 0], { fov: 35, ease: "expo" }),
  ]);
  expect(spans.map((s) => s.channel)).toEqual(["position", "aim", "lens"]);
  expect(spans[2].length).toBeCloseTo(Math.abs(Math.log(35 / 60)), 5);
});

test("optics inheritance, mm/fov/1-over-fstop interpolation, cut resets, and muted keys", () => {
  const wide = cameraAt(0, [{ t: 0, p: [0, 0, 5], l: [0, 0, 0], mm: 50 }], { aspect: 16 / 9 });
  const tall = cameraAt(0, [{ t: 0, p: [0, 0, 5], l: [0, 0, 0], mm: 50 }], { aspect: 9 / 16 });
  expect(wide.fov).toBeCloseTo(fovOf(50, 16 / 9), 5);
  expect(tall.fov).toBeGreaterThan(wide.fov);
  expect(
    cameraAt(0, [{ t: 0, p: [0, 0, 5], l: [0, 0, 0], fov: 60 }], { aspect: 16 / 9 }).mm,
  ).toBeCloseTo(mmOf(60, 16 / 9), 5);

  const f0 = fovOf(24, 16 / 9),
    f1 = fovOf(96, 16 / 9);
  const logMid = cameraAt(
    1,
    [
      { t: 0, p: [0, 0, 5], l: [0, 0, 0], mm: 24, fstop: 0, focus: "Steve.head", ease: "linear" },
      { t: 2, p: [0, 0, 5], l: [0, 0, 0], mm: 96, fstop: 2, ease: "linear" },
      { t: 2.1, cut: true, p: [0, 2, 8], l: [0, 1, 0] },
    ],
    { aspect: 16 / 9 },
  );
  expect(logMid.fov).toBeCloseTo(Math.sqrt(f0 * f1), 5);
  expect(logMid.fstop).toBeCloseTo(4.0, 3);
  expect(logMid.focus).toBe("Steve.head");

  const cutFrame = cameraAt(
    2.1,
    [
      { t: 0, p: [0, 1, 5], l: [0, 1, 0], mm: 85, fstop: 2, focus: "Steve.head" },
      { t: 2.1, cut: true, p: [0, 2, 8], l: [0, 1, 0] },
    ],
    { aspect: 16 / 9 },
  );
  expect(cutFrame).toMatchObject({ fov: 70, fstop: 0, focus: undefined });

  const muted = [
    k(0, [0, 1, 5], [0, 1, 0], { fov: 60 }),
    k(1, [10, 1, 5], [0, 1, 0], { muted: true, fov: 25 }),
    k(2, [2, 1, 5], [0, 1, 0], { motion: "linear", ease: "linear" }),
  ];
  expect(cameraAt(1, muted).p.x).toBe(1);
  expect(cameraAt(2, muted).fov).toBe(60);

  expect(
    cameraKeyOptics(
      [
        { t: 0, mm: 50, fstop: 2.8, focus: 3, handheld: "THE_CLOSEUP" },
        { t: 1, bob: 0.5 },
        { t: 2, cut: true },
      ],
      1,
    ),
  ).toMatchObject({ mm: 50, fstop: 2.8, focus: 3, bob: 0.5 });
  expect(
    cameraAt(0, [k(0, [0, 1, 5], [0, 1, 0], { mm: 85, fov: 60 })], { aspect: 16 / 9 }).fov,
  ).toBeCloseTo(fovOf(85, 16 / 9), 5);
});

test("handheld determinism, desync, strength independence, speed crossfade, and off presets", () => {
  const sample = (t: number, desync: number, octaves: number) =>
    cameraAt(t, [
      k(0, [0, 1, 5], [0, 1, 0], { handheld: { kind: "THE_CLOSEUP", desync, octaves } }),
    ]).l.toArray();
  expect(sample(0.2, 0.3, 1)).toEqual(sample(0.5, 0, 1));
  expect(sample(0.2, 0.3, 3)).not.toEqual(sample(0.2, 0.3, 1));

  const atStrength = (amount: number) =>
    cameraAt(1.34, [
      k(0, [0, 0, 5], [0, 0, 0], {
        handheld: { kind: "THE_CLOSEUP", amount, move: 0.8275, speed: 1.43, offset: 0.331 },
      }),
    ]).p.toArray();
  expect(atStrength(0.41121)).not.toEqual(atStrength(0.41123));

  const speedKeys = [
    k(0, [0, 1.5, 6], [0, 1.5, 0], {
      bob: 0,
      handheld: { kind: "the_closeup", amount: 0.8, speed: 0.5, offset: 0 },
    }),
    k(2, [0, 1.5, 6], [0, 1.5, 0], {
      bob: 0,
      handheld: { kind: "the_closeup", amount: 0.8, speed: 2.3, offset: 1.7 },
      ease: "linear",
    }),
  ];
  expect(cameraAt(0.99, speedKeys).p.distanceTo(cameraAt(1, speedKeys).p)).toBeLessThan(0.02);
  expect(cameraAt(1.01, speedKeys).p.distanceTo(cameraAt(1, speedKeys).p)).toBeLessThan(0.02);

  for (const offVal of ["off", { kind: "the_closeup", amount: 0 }]) {
    const offCam = cameraAt(0.5, [k(0, [0, 1.5, 6], [0, 1.5, 0], { bob: 0, handheld: offVal })]);
    expect(offCam.handheld).toBeUndefined();
    expect(offCam.p.distanceTo(offCam.base.p)).toBe(0);
  }
});

test("resolveFocusDistance, onScreenRanges, anchors, coincident timestamps, arc-length, and sampled keys", () => {
  const camPos = new THREE.Vector3(0, 0, 10);
  const targets: Record<string, THREE.Vector3> = {
    Near: new THREE.Vector3(0, 0, 6),
    Far: new THREE.Vector3(0, 0, 0),
  };
  const scratch = new THREE.Vector3();
  const sharedLookup = (name: string) => (targets[name] ? scratch.copy(targets[name]) : null);
  const rackMid = resolveFocusDistance(
    cameraAt(0.5, [
      k(0, [0, 0, 10], [0, 0, 0], { focus: "Near" }),
      k(2, [0, 0, 10], [0, 0, 0], { focus: "Far", ease: "linear" }),
    ]).focus,
    camPos,
    sharedLookup,
  );
  expect(rackMid).toEqual({ distance: expect.closeTo(5.5, 5), label: "Near->Far" });
  expect(
    resolveFocusDistance({ target: "Near", offset: [0, 0, -2] }, camPos, sharedLookup).distance,
  ).toBeCloseTo(6, 5);
  expect(
    resolveFocusDistance({ point: [0, 0, -6] }, new THREE.Vector3(0, 0, -4), () => null).distance,
  ).toBe(2);
  expect(resolveFocusDistance("Missing", camPos, sharedLookup)).toEqual({});

  const box = new THREE.Box3(new THREE.Vector3(2.8, -0.5, -0.5), new THREE.Vector3(3.2, 0.5, 0.5));
  expect(onScreenRanges(box, [k(0, [0, 0, 5], [0, 0, 0], { mm: 24 })], 1, 16 / 9)).toHaveLength(1);
  expect(onScreenRanges(box, [k(0, [0, 0, 5], [0, 0, 0], { mm: 85 })], 1, 16 / 9)).toHaveLength(0);

  const atAnchor = (t: number) =>
    cameraAt(t, [k(0, { target: "H", offset: [0, 0, 5] }, { target: "H" })], {
      resolveAnchor: (pt) =>
        new THREE.Vector3(t, 1.6, 0).add(new THREE.Vector3().fromArray(pt.offset ?? [0, 0, 0])),
    }).base;
  expect(atAnchor(3).p.toArray()).toEqual([3, 1.6, 5]);
  expect(atAnchor(5).l.toArray()).toEqual([5, 1.6, 0]);

  const dup = cameraAt(
    2,
    [
      k(0, [0, 1, 5], [0, 1, 0], { mm: 35 }),
      k(2, [1, 1, 5], [0, 1, 0], { mm: 50 }),
      k(2, [2, 1, 5], [0, 1, 0], { mm: 85 }),
    ],
    { aspect: 16 / 9 },
  );
  expect(dup.p.toArray().every(Number.isFinite)).toBe(true);
  expect(Number.isFinite(dup.fov)).toBe(true);

  const arcKeys = [
    k(0, [0, 0, 0], [0, 1, 4], { bob: 1, ease: "linear" }),
    k(1, [2, 0, 0], [0, 1, 4], { bob: 1, ease: "linear" }),
    k(4, [3, 0, 4], [0, 1, 4], { bob: 1, ease: "out" }),
  ];
  expect(cameraAt(0.5, arcKeys).distance).toBeCloseTo(cameraAt(0.25, arcKeys).distance * 2, 5);
  expect(cameraAt(1, arcKeys).base.p.toArray()).toEqual([2, 0, 0]);
  expect(cameraAt(3.9, arcKeys).distance).toBeGreaterThan(cameraAt(3, arcKeys).distance);
});

test("antipodal orbit, moving orbit, hold/anticipate/reverse, and channel timing", () => {
  const anti = cameraAt(1, [
    k(0, [0, 0, 5], [0, 0, 0]),
    k(2, [0, 0, -5], [0, 0, 0], { motion: "orbit", ease: "linear" }),
  ]).base;
  expect(anti.p.distanceTo(anti.l)).toBeCloseTo(5, 6);
  expect(anti.p.y).toBeCloseTo(0, 6);

  const moving = cameraAt(1, [
    k(0, [0, 0, 5], [0, 0, 0]),
    k(2, [20, 0, 0], [25, 0, 0], { motion: "orbit", ease: "linear" }),
  ]).base;
  expect(moving.p.distanceTo(moving.l)).toBeCloseTo(5, 5);

  const bobHold = cameraAt(1.98, [
    k(0, [0, 0, 5], [0, 0, 0], { bob: 1, ease: "linear" }),
    k(2, [0, 0, 5], [0, 0, 0], { bob: 1, motion: "hold", ease: "linear" }),
    k(3, [5, 0, 5], [0, 0, 0], { bob: 1, motion: "linear", ease: "linear" }),
  ]);
  expect(bobHold.speed).toBe(0);
  expect(bobHold.p.toArray()).toEqual(bobHold.base.p.toArray());

  const fwd = [k(0, [0, 2, -5], [0, 2, 0]), k(2, [0, 2, 5], [0, 2, 0], { motion: "orbit" })];
  const rev = [
    k(0, [0, 2, 5], [0, 2, 0]),
    k(2, [0, 2, -5], [0, 2, 0], { motion: "orbit", reversePath: true }),
  ];
  expect(cameraAt(0.6, rev).base.p.distanceTo(cameraAt(1.4, fwd).base.p)).toBeLessThan(1e-6);

  const revHold = [
    k(0, [5, 0, 4], [5, 0, 0], { fstop: 8 }),
    k(2, [1, 0, 4], [1, 0, 0], { fstop: 2, motion: "hold", reversePath: true }),
  ];
  expect(cameraAt(1, revHold).sample).toMatchObject({ p: [1, 0, 4], l: [1, 0, 0], fstop: 2 });

  const lensSplit = cameraAt(0.25, [
    k(0, [0, 0, 0], [0, 0, -3], { fov: 40 }),
    k(1, [4, 0, 0], [4, 0, -3], {
      fov: 60,
      ease: "linear",
      easeChannels: { lens: [0.42, 0, 1, 1] },
    }),
  ]);
  expect(lensSplit.base.p.x).toBeCloseTo(1, 4);
  expect(lensSplit.fov).toBeLessThan(43);
});

test("applyCameraFeel preserves wave distance invariance, parity with cameraAt, and non-default up vectors", () => {
  const farL = new THREE.Vector3(),
    closeL = new THREE.Vector3();
  applyCameraFeel({ p: new THREE.Vector3(0, 0, 5), l: farL, roll: 0, t: 3.34, wave: 1 });
  applyCameraFeel({ p: new THREE.Vector3(0, 0, 0.8), l: closeL, roll: 0, t: 3.34, wave: 1 });
  expect(Math.abs(closeL.x / 0.8 - farL.x / 5)).toBeLessThan(0.005);

  const baseP = new THREE.Vector3(2, 1.8, 5),
    baseL = new THREE.Vector3(0, 1.2, 0);
  const hhSpec = { preset: "HANDYCAM_RUN", amount: 1.2, move: 0.8, speed: 1.3, octaves: 2 };
  const freeP = baseP.clone(),
    freeL = baseL.clone();
  const freeOut = applyCameraFeel({
    p: freeP,
    l: freeL,
    roll: 0.1,
    t: 1.7,
    wave: 1.5,
    bob: 0,
    handheld: hhSpec,
  });
  const keyed = cameraAt(
    1.7,
    [0, 3].map((t) => ({
      t,
      p: baseP.toArray(),
      l: baseL.toArray(),
      roll: 0.1,
      wave: 1.5,
      bob: 0,
      handheld: hhSpec,
    })),
  );
  expect(freeOut.roll).toBeCloseTo(keyed.roll, 6);
  expect(freeP.distanceTo(keyed.p)).toBeLessThan(1e-6);
  expect(freeL.distanceTo(keyed.l)).toBeLessThan(1e-6);

  const topDown = cameraAt(
    1.25,
    [
      {
        t: 0,
        p: [0, 10, 0],
        l: [0, 0, 0],
        wave: 1,
        bob: 0.4,
        handheld: { preset: "THE_CLOSEUP", amount: 0.6, speed: 1, move: 1 },
      },
      { t: 3, p: [0, 10, 0], l: [0, 0, 0], wave: 1, bob: 0.4 },
    ],
    cameraTrackOptions({ up: [0, 0, -1] }),
  );
  expect(topDown.p.toArray().every(Number.isFinite)).toBe(true);
  expect(Math.abs(topDown.p.z)).toBeGreaterThan(0.01);
  expect(Math.abs(topDown.p.y - 10)).toBeLessThan(0.01);
});

test("inView performs exact convex frustum-AABB intersection for walls, enclosing boxes, and grazing misses", () => {
  const cam = new THREE.PerspectiveCamera(15, 16 / 9, 0.5, 50);
  cam.position.set(0, 0, 10);
  cam.lookAt(0, 0, 0);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
  const frustum = new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse),
  );
  const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) =>
    new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));

  expect(inView(frustum, box(-10, -10, -5, 1000, 1000, -4.5))).toBe(true);
  expect(inView(frustum, box(-100, -100, -100, 1000, 1000, 100))).toBe(true);
  expect(inView(frustum, new THREE.Box3())).toBe(false);
  expect(inView(frustum, box(-5, -5, 12, 5, 5, 20))).toBe(false);
  expect(inView(frustum, box(2, 2, 9.6, 3, 3, 9.9))).toBe(false);

  const grazing = new THREE.PerspectiveCamera(45, 1, 1, 50);
  grazing.lookAt(1, 0, -1);
  grazing.rotateZ(1e-7);
  grazing.updateProjectionMatrix();
  grazing.updateMatrixWorld();
  const gf = new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(grazing.projectionMatrix, grazing.matrixWorldInverse),
  );
  const falsePos = box(-5, -5, 0, 3, 3, 8);
  expect(gf.intersectsBox(falsePos)).toBe(true);
  expect(inView(gf, falsePos)).toBe(false);
});
