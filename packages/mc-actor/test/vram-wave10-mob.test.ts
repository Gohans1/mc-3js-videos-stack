import { afterEach, expect, mock, spyOn, test } from "bun:test";
import * as MineRender from "minerender/browser";
import * as THREE from "three";

mock.module("minerender", () => MineRender);
const { loadMob } = await import("../src/mob");

afterEach(() => mock.restore());

test("Bug 6: loadMob disposes mob, lit materials, and scroll materials/textures when getAnimations rejects", async () => {
  const key = new MineRender.BasicAssetKey("minecraft", "creeper");
  spyOn(MineRender.Entities, "getEntity").mockResolvedValue({
    id: "creeper",
    key,
    layers: {
      main: {
        render: "cutout",
        layer: {
          texture: [16, 16],
          root: {
            pose: { offset: [0, 0, 0], rotation: [0, 0, 0] },
            cubes: [{ origin: [0, 0, 0], size: [2, 2, 2], uv: [0, 0] }],
            children: {},
          },
        },
      },
      aura: {
        render: "energy_swirl",
        layer: {
          texture: [16, 16],
          root: {
            pose: { offset: [0, 0, 0], rotation: [0, 0, 0] },
            cubes: [{ origin: [0, 0, 0], size: [3, 3, 3], uv: [0, 0] }],
            children: {},
          },
        },
      },
    },
  });
  spyOn(MineRender.Entities, "getAnimations").mockRejectedValue(
    new Error("animations fetch failed"),
  );

  const sharedTexture = new THREE.Texture();
  const sharedMaterial = new THREE.MeshBasicMaterial({ map: sharedTexture });
  const init = MineRender.EntityObject.prototype.init;
  let initCalls = 0;
  spyOn(MineRender.EntityObject.prototype, "init").mockImplementation(function (
    this: MineRender.EntityObject,
  ) {
    initCalls++;
    return init.call(this, sharedMaterial);
  });

  const mobDisposeSpy = spyOn(MineRender.EntityObject.prototype, "dispose");
  const sharedMatDisposed = { count: 0 };
  const sharedTexDisposed = { count: 0 };
  sharedMaterial.addEventListener("dispose", () => sharedMatDisposed.count++);
  sharedTexture.addEventListener("dispose", () => sharedTexDisposed.count++);

  const lambertDisposed = { count: 0 };
  const clonedBasicDisposed = { count: 0 };
  const origMatDispose = THREE.Material.prototype.dispose;
  spyOn(THREE.Material.prototype, "dispose").mockImplementation(function (this: THREE.Material) {
    if (this instanceof THREE.MeshLambertMaterial) lambertDisposed.count++;
    else if (this instanceof THREE.MeshBasicMaterial && this !== sharedMaterial) {
      clonedBasicDisposed.count++;
    }
    return origMatDispose.call(this);
  });

  const clonedTexDisposed = { count: 0 };
  const origTexDispose = THREE.Texture.prototype.dispose;
  spyOn(THREE.Texture.prototype, "dispose").mockImplementation(function (
    this: THREE.Texture,
  ) {
    if (this !== sharedTexture) clonedTexDisposed.count++;
    return origTexDispose.call(this);
  });

  await expect(loadMob("creeper", { root: "http://127.0.0.1/mcasset" })).rejects.toThrow(
    /animations fetch failed/,
  );

  expect(initCalls).toBe(1);
  expect(mobDisposeSpy.mock.calls.length).toBe(1);
  expect(lambertDisposed.count).toBeGreaterThanOrEqual(1);
  expect(clonedBasicDisposed.count).toBeGreaterThanOrEqual(1);
  expect(clonedTexDisposed.count).toBeGreaterThanOrEqual(1);
  expect(sharedMatDisposed.count).toBe(0);
  expect(sharedTexDisposed.count).toBe(0);
});
