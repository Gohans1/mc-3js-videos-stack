import { expect, test } from "bun:test";
import * as THREE from "three";

test("seen refuses a frame drawn by a camera that is not a perspective one", async () => {
  const windowBefore = globalThis.window;
  globalThis.window = {} as typeof globalThis.window;
  try {
    const { seenCheck } = await import("../render/seen.ts");
    const scene = new THREE.Scene();
    const hero = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    hero.name = "hero";
    scene.add(hero);
    let camera: THREE.Camera = new THREE.PerspectiveCamera();
    const render = Object.assign(
      () => void (camera = new THREE.OrthographicCamera()),
      {
        tools: {
          scene,
          get camera() {
            return camera;
          },
          objects: [[hero, "hero"]],
        },
      },
    );

    const lines = await seenCheck(render, { ratio: "9:16" })("hero", 0, 1);

    expect(lines).toEqual([expect.stringMatching(/^ERROR seen: .*0\.00 s.*PerspectiveCamera/)]);
  } finally {
    if (windowBefore === undefined) delete (globalThis as { window?: unknown }).window;
    else globalThis.window = windowBefore;
  }
});
