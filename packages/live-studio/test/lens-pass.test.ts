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
    expect(output[1]).toContain("shader patch the check cannot read");
    expect(JSON.parse(posted[0]!).notJudged).toEqual({ BatchedMesh: ["crates"] });
  });
});

describe("the lens pass inside a draft clip's frame loop", () => {
  const chunk = async (lens, render, first: number, last: number) => {
    await lens.begin(first);
    for (let f = first; f <= last; f++) {
      await render(f / 30);
      await lens.frame(f);
    }
  };
  const quiet = async () => {};
  const throughWall = () => film(0.5, (t, camera) => void camera.position.set(0, 0, t < 29.5 / 30 ? 1 : 0));

  test("poses no frame the clip poses anyway, only the one before a chunk that does not follow", async () => {
    const posed: number[] = [];
    const render = film(-5, (t) => void posed.push(Math.round(t * 30)));
    const lens = draftLens(render, [], [], quiet);
    await chunk(lens, render, 30, 32);
    await lens.end();
    await chunk(lens, render, 33, 34);
    expect(posed).toEqual([29, 30, 31, 32, 33, 34]);
  });

  test("sees what happens on a chunk's first frame, and only warns", async () => {
    const render = film(-5, () => {});
    const wall = render.tools.scene.children[0]!;
    wall.scale.setScalar(0.25);
    const lensed = Object.assign(async (t: number) => void (wall.visible = t > 29.5 / 30), {
      tools: Object.assign(render.tools, { objects: [[wall, "Wall"]] }),
    });
    const lens = draftLens(lensed, [], [], quiet);
    await chunk(lens, lensed, 30, 31);
    expect((await lens.end()).join("\n")).toContain('WARN appears off a cut: "Wall" at 1.00 s');
    const flown = throughWall();
    const other = draftLens(flown, [], [], quiet);
    await chunk(other, flown, 30, 31);
    const lines = (await other.end()).join("\n");
    expect(lines).toContain("1.00 s the lens passes through wall");
    expect(lines).toContain("WARN lens: ");
    expect(lines).not.toContain("ERROR");
  });

  test("a chunk drawn again from its start is reported once", async () => {
    const render = throughWall();
    const lens = draftLens(render, [], [], quiet);
    await chunk(lens, render, 30, 31);
    await chunk(lens, render, 30, 31);
    const lines = await lens.end();
    expect(lines.filter((line) => line.includes("passes through"))).toHaveLength(1);
    expect(lines.join("\n")).toContain("lens 1.00-1.03 s");
  });

  test("lens.json keeps every chunk, also those a recycled page is handed", async () => {
    const posted: string[] = [];
    const send = async (url: string, body: string) => void (url === "/still/lens.json" && posted.push(body));
    const render = throughWall();
    const lens = draftLens(render, [], [], send);
    await chunk(lens, render, 30, 31);
    await lens.end();
    await chunk(lens, render, 32, 33);
    await lens.end();
    const whole = JSON.parse(posted[1]!);
    expect([whole.status, whole.from, whole.findings.length]).toEqual(["fail", 1, 1]);
    const next = draftLens(render, [], [], send, whole);
    await chunk(next, render, 60, 61);
    await next.end();
    const after = JSON.parse(posted[2]!);
    expect([after.from, after.to, after.findings.length]).toEqual([1, 61 / 30, 1]);
  });

  test("a check that breaks warns and never fails the draft", async () => {
    const broken = Object.assign(async () => {}, {
      tools: {
        scene: new THREE.Scene(),
        get camera(): THREE.Camera {
          throw new Error("no bounds");
        },
      },
    });
    const lens = draftLens(broken, [], [], quiet);
    await chunk(lens, broken, 0, 1);
    expect(await lens.end()).toEqual(["WARN lens skipped: no bounds"]);
  });
});
