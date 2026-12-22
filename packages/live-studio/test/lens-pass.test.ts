import { describe, expect, spyOn, test } from "bun:test";

import * as THREE from "three";

import { draftLens, lensCheck } from "../render/lens";

const film = (wallZ: number, pose: (t: number, camera: THREE.Camera) => THREE.Camera | void) => {
  const scene = new THREE.Scene();
  const wall = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 0.02), new THREE.MeshStandardMaterial());
  wall.name = "wall";
  wall.position.z = wallZ;
  scene.add(wall);
  let camera: THREE.Camera = new THREE.PerspectiveCamera(50, 9 / 16, 0.1, 100);
  const tools = {
    scene,
    get camera() {
      return camera;
    },
  };
  return Object.assign(async (t: number) => void (camera = pose(t, camera) ?? camera), { tools });
};

const run = async (render, cuts: number[], seconds: number, send = async (_url: string) => {}) =>
  (await lensCheck(render, cuts, 1000, () => {}, send)("", 0, seconds)).join("\n");

describe("--check lens over a film", () => {
  test("a jump across a wall on a cut is not flying through it", async () => {
    const jump = () => film(0.5, (t, camera) => void camera.position.set(0, 0, t < 0.1 ? 1 : 0));
    expect(await run(jump(), [0.1], 0.2)).toContain("PASS");
    expect(await run(jump(), [], 0.2)).toContain("the lens passes through wall");
  });

  test("looks through the camera of each frame when a shot swaps it", async () => {
    const orthographic = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
    orthographic.position.z = -0.92;
    const swapped = film(-1, (t) => (t < 0.1 ? undefined : orthographic));
    expect(await run(swapped, [0.1], 0.2)).toContain("the lens touches wall");
  });

  test("tells the watchdog it is alive all through a long pass", async () => {
    let clock = 0;
    let frames = 0;
    const heard: number[] = [];
    const now = spyOn(performance, "now").mockImplementation(() => clock);
    const slow = film(-5, () => {
      clock += 1000;
      frames++;
    });
    try {
      await run(slow, [], 1, async (url) => void (url === "/alive" && heard.push(frames)));
    } finally {
      now.mockRestore();
    }
    const gaps = [...heard, frames].map((at, i, all) => at - (all[i - 1] ?? 0));
    expect(Math.max(...gaps)).toBeLessThanOrEqual(3);
  });

  test("a pass never comes without what the check could not judge", async () => {
    const posted: string[] = [];
    const render = film(-5, () => {});
    const batched = new THREE.BatchedMesh(1, 24, 36, new THREE.MeshStandardMaterial());
    batched.name = "crates";
    batched.addInstance(batched.addGeometry(new THREE.BoxGeometry()));
    render.tools.scene.add(batched);
    const output = await lensCheck(render, [], 1000, () => {}, async (url, body) => void (url === "/still/lens.json" && posted.push(body)))("", 0, 0.2);
    expect(output[0]).toContain("PASS");
    expect(output[1]).toContain('BatchedMesh "crates"');
    expect(JSON.parse(posted[0]!).notJudged).toEqual({ BatchedMesh: ["crates"] });
  });
});

describe("the lens pass a draft clip runs by itself", () => {
  const ranges: [number, number][] = [
    [0, 29],
    [30, 59],
    [60, 89],
  ];
  const asked = async (clip) => {
    const spans: number[][] = [];
    await draftLens(async (_target, from, to) => (spans.push([from, to]), []), clip, ranges, 30);
    return spans;
  };

  test("looks at the frames this draft draws", async () => {
    expect(await asked({ span: [30, 45] })).toEqual([[1, 1.5]]);
    expect(await asked({ only: null, unchanged: [0, 2] })).toEqual([[1, 59 / 30]]);
    expect(await asked({ only: [2], unchanged: [] })).toEqual([[2, 89 / 30]]);
    expect(await asked({ only: null, unchanged: [0, 1, 2] })).toEqual([]);
  });

  test("warns and never fails the draft, on a finding or when the pass itself breaks", async () => {
    const whole = { only: null, unchanged: [] };
    const found = await draftLens(async () => ["ERROR lens: 2 finding(s)"], whole, ranges, 30);
    expect(found).toEqual(["WARN lens: 2 finding(s)"]);
    const broken = await draftLens(async () => Promise.reject(new Error("no bounds")), whole, ranges, 30);
    expect(broken).toEqual(["WARN lens skipped: no bounds"]);
  });
});
