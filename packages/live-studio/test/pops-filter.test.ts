import { expect, test } from "bun:test";
import * as THREE from "three";

import { isDistalBone, pickSupportHit } from "../checks/pops.mjs";

test("isDistalBone excludes Mixamo/Rocketbox finger phalanges and toe bases while keeping limbs, hands, and feet", () => {
  for (const excluded of [
    "mixamorigLeftHandThumb1",
    "mixamorigRightHandThumb3",
    "mixamorigLeftHandIndex2",
    "mixamorigRightHandMiddle4",
    "LeftHandRing1",
    "mixamorigRightHandPinky3",
    "mixamorigLeftToeBase",
    "mixamorigRightToeBase",
    "LeftToe_End",
    "RightToe_End",
  ]) {
    expect(isDistalBone(excluded)).toBe(true);
  }
  for (const kept of [
    "mixamorigHips",
    "mixamorigLeftHand",
    "mixamorigRightHand",
    "mixamorigLeftFoot",
    "mixamorigRightFoot",
    "mixamorigLeftForeArm",
    "mixamorigRightLeg",
    "laR",
    "uaL",
    "",
  ]) {
    expect(isDistalBone(kept)).toBe(false);
  }
});

test("pickSupportHit breaks coplanar ties deterministically by id regardless of raycast hit order", () => {
  const a = { distance: 0.03001, id: "aaa-grass" };
  const b = { distance: 0.03, id: "bbb-shadow" };
  const deeper = { distance: 0.04, id: "000-basement" };

  expect(pickSupportHit([a, b, deeper])?.id).toBe("aaa-grass");
  expect(pickSupportHit([b, a, deeper])?.id).toBe("aaa-grass");
  expect(pickSupportHit([deeper, b, a])?.id).toBe("aaa-grass");
  expect(pickSupportHit([deeper])?.id).toBe("000-basement");
  expect(pickSupportHit([])).toBeNull();

  const geo = new THREE.PlaneGeometry(4, 4);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial();
  const m1 = new THREE.Mesh(geo, mat);
  const m2 = new THREE.Mesh(geo, mat);
  m1.uuid = "1111-first";
  m2.uuid = "2222-second";
  m1.updateMatrixWorld(true);
  m2.updateMatrixWorld(true);

  const ray = new THREE.Raycaster(new THREE.Vector3(0, 0.03, 0), new THREE.Vector3(0, -1, 0), 0, 0.06);
  const fromOrder1 = ray
    .intersectObjects([m1, m2], false)
    .map((h) => ({ distance: h.distance, id: h.object.uuid }));
  const fromOrder2 = ray
    .intersectObjects([m2, m1], false)
    .map((h) => ({ distance: h.distance, id: h.object.uuid }));
  expect(pickSupportHit(fromOrder1)?.id).toBe("1111-first");
  expect(pickSupportHit(fromOrder2)?.id).toBe("1111-first");
});

const onStage = async (
  run: (
    check: (
      times: number[],
      from: number,
      to: number,
      cfg?: object,
      shot?: (t: number, main: THREE.Camera) => THREE.Camera,
      lastFrame?: number,
    ) => Promise<string[]>,
    saved: () => any,
  ) => Promise<void>,
) => {
  const fetchBefore = globalThis.fetch;
  const windowBefore = globalThis.window;
  const posted: string[] = [];
  globalThis.window = {} as typeof globalThis.window;
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    if (typeof init?.body === "string" && init.body) posted.push(init.body);
    return new Response();
  }) as typeof fetch;
  try {
    const { popsCheck } = await import("../render/pops.ts");
    const scene = new THREE.Scene();
    const hero = new THREE.Group();
    hero.name = "hero";
    const spine = new THREE.Bone();
    const head = new THREE.Bone();
    head.name = "mixamorigHead";
    spine.add(head);
    hero.add(spine);
    scene.add(hero);
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
    camera.position.set(0, 0, 4);
    camera.lookAt(0, 0, 0);
    const snaps = (times: number[], shot = (_t: number, main: THREE.Camera) => main) => {
      let live = shot(0, camera);
      const draw = (t: number) => {
        live = shot(t, camera);
        head.rotation.y = times.filter((at) => t >= at).length * Math.PI;
      };
      draw.tools = {
        scene,
        get camera() {
          return live;
        },
      };
      return draw;
    };
    await run(
      (times, from, to, cfg = {}, shot, lastFrame = Infinity) =>
        popsCheck(snaps(times, shot), [], [], lastFrame, cfg)("", from, to),
      () => JSON.parse(posted.at(-1)!),
    );
  } finally {
    globalThis.fetch = fetchBefore;
    if (windowBefore === undefined) delete (globalThis as { window?: unknown }).window;
    else globalThis.window = windowBefore;
  }
};
type Saved = { pops: { from: number; jumps: { new?: boolean }[] }[] };
const seconds = (saved: Saved) => saved.pops.map((pop) => pop.from);
const newOnes = (saved: Saved) =>
  saved.pops.filter((pop) => pop.jumps.some((jump) => jump.new)).map((pop) => pop.from);

test("popsCheck drops jumps inside pops.ignoreSpans and marks only the ones no earlier run had", () =>
  onStage(async (check, saved) => {
    await check([1, 3], 0, 4);
    const first = saved();
    expect(seconds(first)).toEqual([1, 3]);

    const lines = await check([1, 2, 3], 0, 4, {
      popsPrevious: first,
      pops: { ignoreSpans: [[2.9, 3.5]] },
    });
    expect(seconds(saved())).toEqual([1, 2]);
    expect(newOnes(saved())).toEqual([2]);
    expect(lines.find((l) => l.startsWith("ERROR"))).toContain(
      "2 pops, 0 slides, 1 new since earlier runs",
    );
    expect(lines.filter((l) => l.includes("NEW"))).toHaveLength(1);
    expect(lines.join("\n")).toContain("ignored 1 pop via");
  }));

test("a check of one span keeps what earlier runs saw elsewhere", () =>
  onStage(async (check, saved) => {
    await check([1, 3.5], 0, 4);
    await check([1], 0, 2, { popsPrevious: saved() });
    await check([1, 2.5, 3.5], 0, 4, { popsPrevious: saved() });
    expect(newOnes(saved())).toEqual([2.5]);

    await check([3.5], 0, 2, { popsPrevious: saved() });
    await check([1, 2.5, 3.5], 0, 4, { popsPrevious: saved() });
    expect(newOnes(saved())).toEqual([1]);
  }));

test("two spans checked in one run are both remembered", () =>
  onStage(async (check, saved) => {
    const run = {};
    await check([1, 3.5], 0, 2, run);
    await check([1, 3.5], 3, 4, run);
    await check([1, 3.5], 0, 4, { popsPrevious: saved() });
    expect(newOnes(saved())).toEqual([]);
  }));

test("popsCheck looks through the camera of each frame when a shot swaps it", () =>
  onStage(async (check, saved) => {
    const away = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
    away.position.set(0, 0, 4);
    away.lookAt(0, 0, 8);
    await check([1], 0, 2, {}, (t, main) => (t < 0.5 ? away : main));
    expect(seconds(saved())).toEqual([1]);
  }));

test("a check that starts on a pop it cannot judge does not forget it", () =>
  onStage(async (check, saved) => {
    await check([1, 3], 0, 4);
    await check([1, 3], 3, 4, { popsPrevious: saved() });
    await check([1, 3], 0, 4, { popsPrevious: saved() });
    expect(newOnes(saved())).toEqual([]);
  }));

test("a pop past the end of a shortened film is forgotten", () =>
  onStage(async (check, saved) => {
    await check([1, 3.5], 0, 4);
    await check([1], 0, 3, { popsPrevious: saved() }, undefined, 89);
    expect(saved().known.pops.map((p: { t: number }) => p.t)).toEqual([1]);
  }));
