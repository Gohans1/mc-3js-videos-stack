import { expect, test } from "bun:test";
import * as THREE from "three";

import { createFlipbook, flipbookFrame, flipbookGrid } from "../src/flipbook";

test("a flipbook seeked by u cross-fades neighbouring cells and holds its ends", () => {
  expect(flipbookFrame(0, 25)).toEqual([0, 1, 0]);
  expect(flipbookFrame(0.5, 25)).toEqual([12, 13, 0]);
  expect(flipbookFrame(1, 25)).toEqual([24, 24, 0]);
  expect(flipbookFrame(-3, 25)).toEqual([0, 1, 0]);
});

test("a looping flipbook wraps, fading its last cell back into the first", () => {
  expect(flipbookFrame(2.9375, 8, true)).toEqual([7, 0, 0.5]);
  expect(flipbookFrame(-0.25, 8, true)).toEqual([6, 7, 0]);
});

test("the grid comes from the sheet's file name, as real-asset get unity: writes it", () => {
  expect(flipbookGrid("vfx/Flame02_16x4.webp")).toEqual({ cols: 16, rows: 4 });
  expect(() => flipbookGrid("vfx/smoke.webp")).toThrow(/smoke\.webp.*_<cols>x<rows>/);
});

test("the sprite takes the shape of a cell, so tall cells are not squashed", () => {
  const texture = new THREE.Texture({ width: 512, height: 256 } as HTMLImageElement);
  const { sprite } = createFlipbook({ texture, cols: 4, rows: 1 });
  expect(sprite.scale.toArray()).toEqual([0.5, 1, 1]);
});

test("a one-shot flipbook is not drawn before it starts or after it ends, a looping one always is", () => {
  const texture = new THREE.Texture({ width: 512, height: 256 } as HTMLImageElement);
  const drawn = (loop: boolean) => {
    const fx = createFlipbook({ texture, cols: 4, rows: 2 }, { loop });
    return [-0.01, 0, 1, 1.01].map((u) => {
      fx.seek(u);
      return fx.material.visible;
    });
  };
  expect(drawn(false)).toEqual([false, true, true, false]);
  expect(drawn(true)).toEqual([true, true, true, true]);
});
