import { describe, expect, test } from "bun:test";

import { strToU8, zipSync } from "fflate";

import { unzipInside } from "../real-asset/unzip";

describe("unzipInside unpacks a downloaded zip only inside its folder", () => {
  test("files keep their folders; folder entries are dropped", () => {
    const zip = zipSync({
      "Rock.gltf": strToU8("g"),
      "standard/": {},
      "standard/x.gltf": strToU8("s"),
    });
    expect(unzipInside(zip, "Rock").map(([name]) => name)).toEqual([
      "Rock.gltf",
      "standard/x.gltf",
    ]);
  });

  test("an entry climbing out with .. or an absolute path refuses the whole zip", () => {
    expect(() => unzipInside(zipSync({ "../evil.js": strToU8("x") }), "Rock")).toThrow(
      /Rock: zip entry \.\.\/evil\.js points outside/,
    );
    expect(() => unzipInside(zipSync({ "C:/evil.js": strToU8("x") }), "Rock")).toThrow(/outside/);
  });
});
