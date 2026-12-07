import { expect, test } from "bun:test";

import * as THREE from "three";

import { animate, ANIMS, type CameraOptics, fitAnimationLengths } from "../src/animate";

const cam = () => ({
  p: new THREE.Vector3(0, 1, 10),
  l: new THREE.Vector3(0, 1, 0),
  fov: 50,
  roll: 0,
  optics: undefined as CameraOptics | undefined,
});
const shots = (anim: unknown) => [{ t: 0 }, { t: 2, anim }, { t: 6 }];
const run = (anim: unknown, t: number) => {
  const c = cam();
  const black = animate(c, t, shots(anim), 9);
  return { ...c, black };
};
const hasOpt = (o: CameraOptics) =>
  o.blur > 0 ||
  o.exposure > 0 ||
  o.fringe > 0 ||
  o.bulge !== 0 ||
  o.sweep > 0 ||
  Math.hypot(o.smearX, o.smearY) > 0;

test("delay, curve, hits, default no-op, and proportional fitAnimationLengths behave accurately", () => {
  const combo = { fx: "push", k: -1, delay: 1, curve: [0.2, 0.4, 0.8, 0.9] };
  expect(run({ combo }, 2.5).p.z).toBe(10);
  expect(run({ combo }, 4.5).p.z).toBeCloseTo(
    run({ combo: { ...combo, delay: undefined } }, 3.5).p.z,
    9,
  );
  expect(run({ combo }, 4.5).p.z).not.toBeCloseTo(
    run({ combo: { ...combo, curve: undefined } }, 4.5).p.z,
    3,
  );

  const pulse = (t: number) => {
    const c = cam();
    animate(c, t, [{ t: 0, hits: [{ t: 0.955, amount: 0, fovPulse: -2, decay: 12 }] }], 4);
    return c.fov;
  };
  expect(pulse(0.954)).toBe(50);
  expect(pulse(0.955)).toBe(48);
  expect(pulse(1.955)).toBeCloseTo(50, 4);

  const idle = run(undefined, 3);
  expect(idle.p.toArray()).toEqual([0, 1, 10]);
  expect(idle.black).toBe(0);
  expect(run({ in: { fx: "nope" } }, 2).black).toBe(0);

  expect(fitAnimationLengths(3, 1, 2)).toEqual([1.5, 0.5]);
  const [entrance, exit] = fitAnimationLengths(6, 2, 4);
  expect(run({ in: { fx: "fade", len: 6 }, out: { fx: "fade", len: 2 } }, 2 + entrance).black).toBe(
    0,
  );
  expect(
    run({ in: { fx: "fade", len: 6 }, out: { fx: "fade", len: 2 } }, 6 - exit / 2).black,
  ).toBeCloseTo(0.5, 6);
});

test("In/Out/Combo/vertigo/curves re-time cleanly and black veils stay monotone", () => {
  const anim = { in: { fx: "push", len: 1 }, out: { fx: "push", len: 1 } };
  expect(run(anim, 2).p.z).toBeCloseTo(11.5, 6);
  expect(run(anim, 3).p.z).toBeCloseTo(10, 6);
  expect(run(anim, 6 - 1e-9).p.z).toBeCloseTo(8.5, 4);
  expect(run({ combo: { fx: "push", k: 2 } }, 6 - 1e-9).p.z).toBeCloseTo(7, 4);

  const vertigo = run({ combo: { fx: "vertigoIn" } }, 6 - 1e-9);
  const size = (x: { p: THREE.Vector3; l: THREE.Vector3; fov: number }) =>
    x.p.distanceTo(x.l) * Math.tan(((x.fov / 2) * Math.PI) / 180);
  expect(size(vertigo)).toBeCloseTo(size(cam()), 4);

  const entrance = (curve: string | undefined, t: number) =>
    run({ in: { fx: "push", len: 1, curve } }, t).p.z;
  expect(entrance("snap", 2.5)).toBeLessThan(entrance("linear", 2.5));
  expect(entrance("smooth", 2.25)).toBeGreaterThan(entrance("linear", 2.25));

  const logFov = (t: number) =>
    Math.log(run({ in: { fx: "logZoomIn", len: 1, curve: "linear" } }, t).fov);
  expect(logFov(2.25) - logFov(2.0)).toBeCloseTo(logFov(2.5) - logFov(2.25), 5);

  for (const fx of ["fade", "blackDip", "occluderDive"]) {
    for (const curve of ["linear", "snap"] as const) {
      const ent = Array.from(
        { length: 11 },
        (_, i) => run({ in: { fx, len: 1, curve } }, 2 + i / 10).black,
      );
      expect(ent.every((b, i) => i === 0 || b <= ent[i - 1] + 1e-9)).toBe(true);
      const ex = Array.from(
        { length: 11 },
        (_, i) => run({ out: { fx, len: 1, curve } }, 5 + (i / 10) * 0.9999).black,
      );
      expect(ex.every((b, i) => i === 0 || b >= ex[i - 1] - 1e-9)).toBe(true);
    }
  }
});

test("flip mirrors lateral/yawed/stacked/sweep/smear axes and optics scales optical channels only", () => {
  const slide = run({ combo: { fx: "slideR" } }, 6 - 1e-9);
  const slideFlip = run({ combo: { fx: "slideR", flip: true } }, 6 - 1e-9);
  expect(slideFlip.p.x).toBeCloseTo(-slide.p.x, 6);

  const angledBase = () => ({
    p: new THREE.Vector3(4, 2, 8),
    l: new THREE.Vector3(-1, 1.5, 0),
    fov: 50,
    roll: 0.25,
    optics: undefined as CameraOptics | undefined,
  });
  const a0 = angledBase(),
    a1 = angledBase(),
    a2 = angledBase();
  animate(a1, 2.3, shots({ in: { fx: "whipDipL", len: 1 } }), 9);
  animate(a2, 2.3, shots({ in: { fx: "whipDipL", len: 1, flip: true } }), 9);
  const baseRight = a0.l
    .clone()
    .sub(a0.p)
    .normalize()
    .cross(new THREE.Vector3(0, 1, 0))
    .normalize();
  expect(a2.p.clone().sub(a0.p).dot(baseRight)).toBeCloseTo(
    -a1.p.clone().sub(a0.p).dot(baseRight),
    6,
  );
  expect(a2.roll - a0.roll).toBeCloseTo(-(a1.roll - a0.roll), 6);

  const comboOnly = run({ combo: { fx: "slideR" } }, 2.3);
  const stacked = run({ combo: { fx: "slideR" }, in: { fx: "panL", len: 1 } }, 2.3);
  const stackedFlip = run({ combo: { fx: "slideR" }, in: { fx: "panL", len: 1, flip: true } }, 2.3);
  expect(stackedFlip.l.x - comboOnly.l.x).toBeCloseTo(-(stacked.l.x - comboOnly.l.x), 5);

  const sweepA = run({ combo: { fx: "lightSweep" } }, 3);
  const sweepB = run({ combo: { fx: "lightSweep", flip: true } }, 3);
  expect(sweepB.optics!.sweepPos).toBeCloseTo(1 - sweepA.optics!.sweepPos, 6);

  const whip = run({ in: { fx: "whipDipL", len: 1 } }, 2.5);
  const whipHalf = run({ in: { fx: "whipDipL", len: 1, optics: 0.5 } }, 2.5);
  const whipFlip = run({ in: { fx: "whipDipL", len: 1, flip: true } }, 2.5);
  expect(whipHalf.optics!.smearX).toBeCloseTo(whip.optics!.smearX * 0.5, 6);
  expect(whipFlip.optics!.smearX).toBeCloseTo(-whip.optics!.smearX, 6);

  const dive = run({ out: { fx: "occluderDive", len: 1 } }, 5.95);
  const diveOff = run({ out: { fx: "occluderDive", len: 1, optics: 0 } }, 5.95);
  expect(dive.optics!.blur).toBeGreaterThan(0.6);
  expect(diveOff.optics!.blur).toBe(0);
  expect(diveOff.black).toBeCloseTo(dive.black, 6);
});

test("ANIMS catalog pairs seams, stays deterministic with accurate optics/flip flags, and zeroes optics at rest boundaries", () => {
  for (const fx of ANIMS.out.filter((x) => x.pair)) {
    expect(ANIMS.in.some((y) => y.id === fx.pair || y.pair === fx.pair)).toBe(true);
  }
  for (const fx of ANIMS.in.filter((x) => x.pair)) {
    expect(ANIMS.out.some((y) => y.id === fx.pair || y.pair === fx.pair)).toBe(true);
  }

  for (const [slot, list] of Object.entries(ANIMS)) {
    expect(new Set(list.map((x) => x.id)).size).toBe(list.length);
    for (const fx of list) {
      const anim = { [slot]: { fx: fx.id } },
        t = slot === "out" ? 5.95 : 2.05;
      const a = run(anim, t),
        b = run(anim, t);
      expect([a.p.toArray(), a.l.toArray(), a.fov, a.roll, a.black, a.optics]).toEqual([
        b.p.toArray(),
        b.l.toArray(),
        b.fov,
        b.roll,
        b.black,
        b.optics,
      ]);
      expect(
        !a.p.equals(cam().p) ||
          !a.l.equals(cam().l) ||
          a.fov !== 50 ||
          a.roll !== 0 ||
          a.black > 0 ||
          hasOpt(a.optics!),
      ).toBe(true);

      const writesOptics = [2.05, 2.42, 4, 5.42, 5.95].some((s) => hasOpt(run(anim, s).optics!));
      expect(writesOptics, `${slot}:${fx.id} optics`).toBe(
        Boolean((fx as { optics?: boolean }).optics),
      );

      const flippedAnim = { [slot]: { fx: fx.id, flip: true } };
      const changesOnFlip = [2.2, 3, 5.8].some((s) => {
        const u = run(anim, s),
          f = run(flippedAnim, s);
        return (
          u.p.distanceTo(f.p) > 1e-6 ||
          u.l.distanceTo(f.l) > 1e-6 ||
          Math.abs(u.roll - f.roll) > 1e-6 ||
          Math.abs(u.optics!.sweepPos - f.optics!.sweepPos) > 1e-6 ||
          Math.abs(u.optics!.smearX - f.optics!.smearX) > 1e-6
        );
      });
      expect(changesOnFlip, `${slot}:${fx.id} flip`).toBe(Boolean((fx as { flip?: boolean }).flip));

      const restTime = slot === "in" ? 3.0 : slot === "out" ? 5.0 : 2.0;
      const o = run({ [slot]: { fx: fx.id, len: 1 } }, restTime).optics!;
      expect(
        Math.max(
          Math.abs(o.blur),
          Math.abs(o.exposure),
          Math.abs(o.fringe),
          Math.abs(o.bulge),
          Math.abs(o.sweep),
          Math.hypot(o.smearX, o.smearY),
        ),
      ).toBeLessThanOrEqual(1e-4);
    }
  }
});

test("custom animation catalog, Shot.hits rotational trauma, and Cinetic impulse tagging work", () => {
  const customCat = {
    in: [
      {
        id: "aiSpiral",
        title: "AI Spiral",
        cat: "Custom",
        len: 1,
        apply: (c: ReturnType<typeof cam>, u: number, _t: number, k: number) => {
          c.p.x += (1 - u) * 3 * k;
          c.optics!.smearX = (1 - u) * 0.5;
        },
      },
    ],
    out: [],
    combo: [],
  };
  const customCam = cam();
  animate(customCam, 2.5, shots({ in: { fx: "aiSpiral", len: 1, k: 2 } }), 9, customCat);
  expect(customCam.p.x).toBeCloseTo(3, 5);
  expect(customCam.optics!.smearX).toBeCloseTo(0.25, 5);

  const sHits = [{ t: 0 }, { t: 2, hits: [{ t: 2.5, amount: 0.8 }] }];
  const during = cam(),
    after = cam();
  animate(during, 2.55, sHits, 9);
  animate(after, 3.5, sHits, 9);
  expect(during.p.toArray()).toEqual(cam().p.toArray());
  expect(during.l.distanceTo(cam().l) + Math.abs(during.roll)).toBeGreaterThan(1e-3);
  expect(during.optics!.impulse).toBe("hit");
  expect(after.optics!.impulse).toBeUndefined();

  expect(run({ in: { fx: "whipDipL", len: 1 } }, 2.5).optics!.impulse).toBe("whip");
  expect(run({ in: { fx: "whipDipL", len: 1 } }, 3.0).optics!.impulse).toBeUndefined();
  expect(run({ in: { fx: "snapZoomIn", len: 1 } }, 2.5).optics!.impulse).toBe("snap");
});
