import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

import { createSwiftShaderWebView } from "./helpers/webview.mjs";

const initial = {
  curve: [
    [0, 1],
    [0.5, 1],
    [1, 1],
  ],
};
let server, page;
beforeAll(async () => {
  const bundle = await Bun.build({
    entrypoints: [fileURLToPath(new URL("./speed-curve-page.tsx", import.meta.url))],
    target: "browser",
  });
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    routes: {
      "/": new Response(
        `<!doctype html>
         <style>svg[aria-label="Speed curve editor"]{width:560px;height:320px;display:block}</style>
         <script>
           window.fixtureErrors = [];
           addEventListener('error', event => fixtureErrors.push(event.message ?? event.target.src), true);
           addEventListener('unhandledrejection', event => fixtureErrors.push(String(event.reason)));
         </script>
         <main></main><script type="module" src="/fixture.js"></script>`,
        { headers: { "Content-Type": "text/html" } },
      ),
      "/fixture.js": new Response(bundle.outputs[0], {
        headers: { "Content-Type": "text/javascript" },
      }),
      "/api/speed-curve-fixture": Response.json({ version: "1", data: initial }),
    },
  });
  page = await createSwiftShaderWebView({ width: 900, height: 650 });
}, 45000);

beforeEach(async () => {
  await page.navigate(server.url.href);
  const until = Date.now() + 5000;
  while (Date.now() < until) {
    if (await page.evaluate(`Boolean(document.querySelector('[aria-label="Speed point 2"]'))`))
      return;
    await Bun.sleep(20);
  }
  throw new Error(`The speed curve editor did not open: ${await page.evaluate("window.fixtureErrors")}`);
}, 45000);

afterAll(() => {
  page?.close();
  server?.stop();
});

test("dragging starts preview immediately, coalesces later moves and commits the last move as one undo", async () => {
  const result = await page.evaluate(`(async()=>{
    const editor = window.speedCurve;
    editor.start();
    for (let i = 1; i <= 24; i++) editor.move(0.5 + i * 0.005, 1 + i / 24);
    const beforeFrame = editor.read();
    await editor.frame();
    const preview = editor.read();
    editor.move(0.66, 3);
    document.querySelector('svg[aria-label="Speed curve editor"]').style.width = "700px";
    editor.end();
    const committed = editor.read().point;
    editor.undo();
    await editor.frame();
    return {beforeFrame, preview, committed, undone: editor.read().point};
  })()`);
  expect(result.beforeFrame.previews).toBe(1);
  expect(result.beforeFrame.point[0]).toBeCloseTo(0.505, 3);
  expect(result.preview.previews).toBe(2);
  expect(result.preview.point[0]).toBeCloseTo(0.62);
  expect(result.preview.point[1]).toBeCloseTo(2);
  expect(result.committed[0]).toBeCloseTo(0.66);
  expect(result.committed[1]).toBeCloseTo(3);
  expect(result.undone).toEqual(initial.curve[1]);
});

test.each(["pointercancel", "lostpointercapture", "Escape", "unmount"])(
  "%s restores the pre-drag point before the pending move can preview",
  async (cancel) => {
    const result = await page.evaluate(`(async()=>{
      const editor = window.speedCurve;
      editor.start();
      editor.move(0.62, 2);
      await editor.frame();
      editor.move(0.66, 3);
      if (${JSON.stringify(cancel)} === "Escape") editor.key("Escape");
      else if (${JSON.stringify(cancel)} === "unmount") editor.unmount();
      else editor.end(${JSON.stringify(cancel)});
      await editor.frame();
      return editor.read();
    })()`);
    expect(result).toEqual({ point: initial.curve[1], previews: 1 });
  },
);

test("the focused speed point can still be edited immediately with the arrow keys", async () => {
  const result = await page.evaluate(`(() => {
    window.speedCurve.key("ArrowUp");
    return window.speedCurve.read();
  })()`);
  expect(result).toEqual({ point: [0.5, 1.1], previews: 0 });
});
