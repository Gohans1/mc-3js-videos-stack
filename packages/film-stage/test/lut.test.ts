import { expect, test } from "bun:test";

import * as THREE from "three/webgpu";

import { LutEffect, lutTexture, readLUT } from "../src/lut";

test("cube domains survive loading and 3dl channel order matches cube", () => {
  const size = 5,
    cube: string[] = [],
    dl: string[] = [];
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) {
        cube.push(`${r / 4} ${g / 4} ${b / 4}`);
        dl.push(`${Math.round(b * 1023.75)} ${Math.round(g * 1023.75)} ${Math.round(r * 1023.75)}`);
      }
  const a = readLUT(
    `LUT_3D_SIZE 5\nDOMAIN_MIN 0.1 0.2 0.3\nDOMAIN_MAX 0.7 0.8 0.9\n${cube.join("\n")}`,
  );
  const b = readLUT(`0 256 512 768 1024\n${dl.join("\n")}`, "3dl");
  const error = Math.max(...[...a.image.data!].map((v, i) => Math.abs(v - b.image.data![i])));
  expect(error).toBeLessThanOrEqual(1 / 4096);
  expect(a.userData.domainMin.toArray()).toEqual([0.1, 0.2, 0.3]);
  expect(a.userData.domainMax.toArray()).toEqual([0.7, 0.8, 0.9]);
  a.dispose();
  b.dispose();
});

const grey = () => lutTexture(new Float32Array(2 ** 3 * 4).fill(0.5), 2);

test("the shaper picks sRGB encoding on both ends, and explicit choices win", () => {
  const lut = grey();
  const own = new LutEffect(lut);
  const ends = (effect: LutEffect) => [effect.encodesSrgbInput, effect.decodesSrgbOutput];
  expect(own.shaper).toBe("none");
  expect(ends(own)).toEqual([true, true]);
  own.shaper = "log2";
  expect(own.shaper).toBe("log2");
  expect(ends(own)).toEqual([false, false]);
  own.shaper = "none";
  expect(ends(own)).toEqual([true, true]);

  const chosen = new LutEffect(lut, { encodeSrgbInput: false, decodeSrgbOutput: true });
  chosen.shaper = "log2";
  expect(ends(chosen)).toEqual([false, true]);
  lut.dispose();
});

test("a plain table put in after one with its own domain reads the whole 0–1 range", () => {
  const narrow = grey();
  narrow.userData = {
    domainMin: new THREE.Vector3(0.1, 0.2, 0.3),
    domainMax: new THREE.Vector3(0.9, 0.8, 0.7),
  };
  const plain = grey();
  const effect = new LutEffect(narrow);
  const domain = () =>
    [effect.inputs.uDomainMin, effect.inputs.uDomainMax].map((node) =>
      (node as unknown as { value: THREE.Vector3 }).value.toArray(),
    );
  expect(domain()).toEqual([
    [0.1, 0.2, 0.3],
    [0.9, 0.8, 0.7],
  ]);
  effect.lut = plain;
  expect(domain()).toEqual([
    [0, 0, 0],
    [1, 1, 1],
  ]);
  narrow.dispose();
  plain.dispose();
});
