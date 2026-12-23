import assert from "node:assert/strict";
import { test } from "node:test";

import * as THREE from "three";

import { summarize } from "../checks/touch.mjs";

test("whole-film touch awaits asynchronous frames and stays within a fractional endpoint", async () => {
  const windowBefore = globalThis.window;
  globalThis.window = {};
  try {
    const { touchCheck } = await import("../render/touch.ts");
    const scene = new THREE.Scene();
    const actor = new THREE.Group();
    actor.soleNow = (_, out) => out.copy(actor.position);
    actor.visible = false;
    actor.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
    scene.add(actor);
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
    camera.position.set(0, 0, 5);
    const render = () => {};
    render.renderFrame = async () => {
      await Promise.resolve();
      actor.visible = true;
    };
    render.tools = { scene, camera, objects: [[actor, "steve"]], bones: {} };

    const lines = await touchCheck(render)("", 0, 1.06);

    assert.match(lines.join("\n"), /steve 0\.00-1\.00 s: near a surface 0%/);
  } finally {
    if (windowBefore === undefined) delete globalThis.window;
    else globalThis.window = windowBefore;
  }
});

test("the worst frames are circled through the camera that drew them", async () => {
  const windowBefore = globalThis.window;
  const documentBefore = globalThis.document;
  const circles = [];
  const context = new Proxy(
    {},
    { get: (_, key) => (key === "arc" ? (x) => circles.push(x) : () => ({ width: 0 })) },
  );
  globalThis.window = {};
  globalThis.document = {
    getElementById: () => ({ width: 200, height: 200 }),
    createElement: () => ({ getContext: () => context }),
  };
  try {
    const { touchCheck } = await import("../render/touch.ts");
    const scene = new THREE.Scene();
    const actor = new THREE.Group();
    actor.soleNow = (_, out) => out.copy(actor.position);
    actor.add(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), new THREE.MeshBasicMaterial()));
    const desk = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial());
    desk.name = "desk";
    scene.add(actor, desk);
    const look = (x) => {
      const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
      camera.position.set(x, 0, 5);
      camera.updateMatrixWorld();
      return camera;
    };
    let camera = look(0);
    const render = () => void (camera = look(1.5));
    render.tools = {
      scene,
      get camera() {
        return camera;
      },
      objects: [[actor, "steve"]],
      bones: {},
    };

    const lines = await touchCheck(render)("", 0, 1);

    assert.match(lines.map((line) => line.still ?? line).join("\n"), /worst\.jpg/);
    assert.ok(circles.length && circles.every((x) => x % 100 < 40), `circles at x ${circles}`);
  } finally {
    globalThis.window = windowBefore;
    globalThis.document = documentBefore;
  }
});

const DT = 1 / 30;
const frames = (n, at) =>
  Array.from({ length: n }, (_, i) => ({
    t: i * DT,
    d: Infinity,
    part: "laR",
    surface: "desk",
    speed: 0,
    p: [0, 0, 0],
    ...at(i * DT),
  }));

test("one frame deep inside a surface is a sink, the deepest frame shown", () => {
  const s = summarize(
    "Steve",
    frames(30, (t) => (Math.abs(t - 0.5) < 0.02 ? { d: -0.08 } : { d: 0.2 })),
  );
  assert.deepEqual(
    s.worst.map((w) => w.kind),
    ["SINK"],
  );
  assert.match(s.lines.join("\n"), /laR 8\.0 cm inside desk/);
});

test("a touch sinking 2 cm (mc-actor's own) or a 4 cm clip is a touch, not a fault", () => {
  const s = summarize(
    "Steve",
    frames(30, () => ({ d: -0.04 })),
  );
  assert.equal(s.worst.length, 0);
  assert.match(s.lines.join("\n"), /touch 0\.00-0\.97: laR on desk/);
  assert.match(s.lines.join("\n"), /No on-screen SINK or HOVER faults.*6\.25 cm/);
});

test("a still hand held 3 cm off the desk for half a second hovers; a moving one passes", () => {
  assert.deepEqual(
    summarize(
      "Steve",
      frames(30, (t) => (t < 0.5 ? { d: 0.03 } : {})),
    ).worst.map((w) => w.kind),
    ["HOVER"],
  );
  assert.equal(
    summarize(
      "Steve",
      frames(30, (t) => (t < 0.5 ? { d: 0.03, speed: 1 } : {})),
    ).worst.length,
    0,
  );
});

test("a sink the film camera does not show says so", () => {
  const s = summarize(
    "Steve",
    frames(30, (t) => (Math.abs(t - 0.5) < 0.02 ? { d: -0.08, inFrame: false } : { d: 0.2 })),
  );
  assert.match(s.lines.join(" "), /1 more off screen/);
});
