import { afterEach, expect, mock, spyOn, test } from "bun:test";
import * as MineRender from "minerender/browser";
import * as THREE from "three";

mock.module("minerender", () => MineRender);
const { loadMob } = await import("../src/mob");

afterEach(() => mock.restore());

test("Bug 5: loadMob disposes EntityObject geometries when mob.init fails mid-texture application", async () => {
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

  spyOn(MineRender.EntityObject.prototype, "applyTextures").mockRejectedValue(
    new Error("mid-init texture fetch failed"),
  );
  const mobDisposeSpy = spyOn(MineRender.EntityObject.prototype, "dispose");
  const geoDisposeSpy = spyOn(THREE.BufferGeometry.prototype, "dispose");

  await expect(loadMob("creeper", { root: "http://127.0.0.1/mcasset" })).rejects.toThrow(
    /mid-init texture fetch failed/,
  );

  expect(mobDisposeSpy.mock.calls.length).toBe(1);
  expect(geoDisposeSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
});
