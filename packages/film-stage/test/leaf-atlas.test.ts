import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as THREE from "three";

import { createAcaciaTree, createSpruceTree, growGardenTreeSpecies } from "../src/nature";

const LEAF = [70, 140, 30];

const onePaintedPatch = (canvas: { width: number; height: number }) =>
  new Proxy(
    {
      getImageData: (_x: number, _y: number, width: number, height: number) => {
        const data = new Uint8ClampedArray(width * height * 4);
        data.set([...LEAF, 255], (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4);
        return { data, width, height };
      },
      createLinearGradient: () => ({ addColorStop: () => {} }),
      createRadialGradient: () => ({ addColorStop: () => {} }),
      createImageData: (width: number, height: number) => ({
        data: new Uint8ClampedArray(width * height * 4),
        width,
        height,
      }),
    } as Record<string | symbol, unknown>,
    { get: (ctx, key) => (key === "canvas" ? canvas : (ctx[key] ?? (() => {}))) },
  );

const globals = globalThis as { document?: unknown };
const realDocument = globals.document;

describe("procedural leaf atlases", () => {
  beforeAll(() => {
    globals.document = {
      createElement: () => {
        const canvas = { width: 0, height: 0, getContext: () => onePaintedPatch(canvas) };
        return canvas;
      },
    };
  });
  afterAll(() => {
    globals.document = realDocument;
  });

  test.each([
    ["acacia", () => createAcaciaTree({ seed: 3 })],
    ["spruce", () => createSpruceTree({ seed: 3 })],
    ["garden tree", () => growGardenTreeSpecies({ seed: 3 })],
  ])("%s gives the GPU leaf colour under its clear texels, not the black a canvas keeps there", (_name, grow) => {
    const tree = grow();
    const map = tree.leaf.material.map as THREE.DataTexture;
    expect(Array.from((map.image.data ?? []).slice(0, 4))).toEqual([...LEAF, 0]);
    tree.dispose();
  });
});
