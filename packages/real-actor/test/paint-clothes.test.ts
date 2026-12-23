import { expect, test } from "bun:test";
import * as THREE from "three";

import { paintClothes, type BodySpacePaint } from "../src/wardrobe";

const SIZE = 64;

const paintQuad = (paint: BodySpacePaint) => {
  const geometry = new THREE.PlaneGeometry(1, 1);
  const count = geometry.getAttribute("position").count;
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(Array.from({ length: count * 4 }, () => 0), 4));
  geometry.setAttribute(
    "skinWeight",
    new THREE.Float32BufferAttribute(Array.from({ length: count * 4 }, (_, i) => (i % 4 ? 0 : 1)), 4),
  );
  const material = new THREE.MeshStandardMaterial({ name: "m_body" });
  material.map = new THREE.Texture({ width: SIZE, height: SIZE } as unknown as HTMLImageElement);
  const mesh = new THREE.SkinnedMesh(geometry, material);
  const bone = new THREE.Bone();
  mesh.add(bone);
  mesh.bind(new THREE.Skeleton([bone]));
  const root = new THREE.Group().add(mesh);
  let pixels = new Uint8ClampedArray(0);
  let calls = 0;
  paintClothes(
    root,
    (at, rgb) => {
      calls++;
      return paint(at, rgb);
    },
    {
      createCanvas: (width, height) =>
        ({
          width,
          height,
          getContext: () => ({
            drawImage: () => {},
            getImageData: () => ({ data: new Uint8ClampedArray(width * height * 4) }),
            putImageData: (image: ImageData) => {
              pixels = image.data;
            },
          }),
        }) as unknown as HTMLCanvasElement,
    },
  );
  return { calls, red: (x: number) => pixels[(32 * SIZE + x) * 4]! };
};

test("paintClothes samples a flat texel sparsely and anti-aliases only where the colour changes", () => {
  const edge = 0.5 / SIZE;
  const { calls, red } = paintQuad((at) => (at.x < edge ? [200, 0, 0] : [100, 0, 0]));
  expect(red(10)).toBe(200);
  expect(red(50)).toBe(100);
  expect(red(32)).toBeGreaterThan(120);
  expect(red(32)).toBeLessThan(180);
  expect(calls).toBeLessThan(SIZE * SIZE * 8);
});
