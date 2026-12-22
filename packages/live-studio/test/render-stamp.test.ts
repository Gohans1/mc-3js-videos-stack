import { expect, test } from "bun:test";

import { renderStamp } from "../src/render-stamp.mjs";

const cfg = { W: 1440, H: 2560, draft: false, list: false, choices: {}, inspect: null, lab: null, hide: [], isolate: [] };
const clip = { chunk: 30, samples: 4, only: [2] };
const gpu = { fps: 30, entry: null, swiftshader: false };

test("a GPU render keeps the stamp its chunks on disk were saved with, a SwiftShader one never matches it", () => {
  expect(renderStamp("files", cfg, gpu, clip)).toBe("21b8b01e4ecddb72");
  expect(renderStamp("files", cfg, { ...gpu, swiftshader: true }, clip)).not.toBe("21b8b01e4ecddb72");
});
