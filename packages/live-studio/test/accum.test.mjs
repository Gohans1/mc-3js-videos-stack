import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { createSwiftShaderWebView } from "./helpers/webview.mjs";

let view, server;
before(async () => {
  const built = await Bun.build({
    entrypoints: [fileURLToPath(new URL("./accum-page.ts", import.meta.url))],
    target: "browser",
  });
  const js = built.outputs[0];
  server = Bun.serve({
    port: 0,
    fetch: (req) =>
      new URL(req.url).pathname === "/page.js"
        ? new Response(js)
        : new Response('<!doctype html><script type="module" src="/page.js"></script>', {
            headers: { "content-type": "text/html" },
          }),
  });
  view = await createSwiftShaderWebView({ webgl: true });
  await view.navigate(server.url.href);
});
after(() => {
  view?.close();
  server?.stop(true);
});
const average = (pictures, mode) =>
  view.evaluate(`average(${JSON.stringify(pictures)}, ${JSON.stringify(mode)})`);

for (const mode of ["shared", "own"]) {
  test(`${mode}: black and white average to half the light (sRGB 188), as a shutter does, not half the code (128)`, async () => {
    for (const grey of await average([0, 255], mode))
      assert.ok(Math.abs(grey - 188) <= 1, String(grey));
  });

  test(`${mode}: one picture taken 32 times comes back exactly, every step of a ramp kept`, async () => {
    assert.deepEqual(
      await average(Array(32).fill("ramp"), mode),
      Array.from({ length: 64 }, (_, x) => x * 4),
    );
  });

  test(`${mode}: resolve dither gates near-black and near-white while dithering midtones`, async () => {
    const black = await average([0, 0, 0, 0], mode);
    const nearBlack = await average([0, 0, 0, 1], mode);
    const white = await average([255, 255, 255, 255], mode);
    const nearWhite = await average([254, 255, 255, 255], mode);
    const mid = await average([127, 128], mode);
    assert.ok(black.every((v) => v === 0), `pure black lifted: ${black.join(",")}`);
    assert.ok(nearBlack.every((v) => v === 0), `near-black lifted (gate missing): ${nearBlack.join(",")}`);
    assert.ok(white.every((v) => v === 255), `pure white dropped: ${white.join(",")}`);
    assert.ok(nearWhite.every((v) => v === 255), `near-white dropped (gate missing): ${nearWhite.join(",")}`);
    assert.ok(mid.includes(127) && mid.includes(128), `midtone not dithered: ${mid.join(",")}`);
  });
}

test("uses single RGBA32F target with EXT_float_blend and matches ping-pong fallback bit-for-bit", async () => {
  const res = await view.evaluate(`compareFloatBlendVsPingPong(["ramp", 0, 255, "ramp", 128, 64, 192, "ramp"])`);
  assert.equal(res.pingPongMeta.mode, "ping-pong");
  assert.equal(res.pingPongMeta.targetCount, 2);
  const info = await view.evaluate(`accumInfo("shared")`);
  if (info.hasFloatBlend) {
    assert.equal(res.blendMeta.mode, "float-blend");
    assert.equal(res.blendMeta.targetCount, 1);
  }
  assert.deepEqual(res.blendOut, res.pingPongOut);
});
