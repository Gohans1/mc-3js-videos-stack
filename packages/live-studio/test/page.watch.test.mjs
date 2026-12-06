import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { openFilm, STUDIO } from "../src/film.mjs";
import { buildPage, pathPattern, resolveSourcemap } from "../src/page.mjs";

test("a hand-edited file's pattern matches its path however the slashes and drive letter are written, and nothing else", () => {
  const f = String.raw`C:\Users\a\films\x (1)\src\timeline\cam.json`,
    re = pathPattern(f);
  assert.ok(re.test(f));
  assert.ok(re.test("C:/Users/a/films/x (1)/src/timeline/cam.json"));
  assert.ok(re.test("c:/Users/a/films/x (1)/src/timeline/cam.json"));
  assert.ok(!re.test(`${f}x`));
  assert.ok(!re.test(f.replace("cam.json", "camxjson")));
  assert.ok(!re.test(f.replace("cam.json", "props.json")));
});

test("resolveSourcemap defaults to false and enables sourcemaps only when LIVE_SOURCEMAP=1", () => {
  assert.equal(resolveSourcemap({}), false);
  assert.equal(resolveSourcemap({ LIVE_SOURCEMAP: "0" }), false);
  assert.equal(resolveSourcemap({ LIVE_SOURCEMAP: "true" }), false);
  assert.equal(resolveSourcemap({ LIVE_SOURCEMAP: "1" }), true);
});

test("LIVE_SOURCEMAP=1 emits sourcemaps and non-watch buildPage detaches its exit listener", async () => {
  const cache = join(STUDIO, ".studio");
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(join(cache, "studio-page-watch-"));
  const prevSourcemap = process.env.LIVE_SOURCEMAP;
  let film;
  let page;
  try {
    cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ "live-studio": { timingTimeline: "src/timing.json" } }),
    );
    writeFileSync(join(dir, "src/timing.json"), "{}");
    film = openFilm(dir, { send() {} });
    const exitListenersBefore = process.listenerCount("exit");
    process.env.LIVE_SOURCEMAP = "1";
    page = await buildPage(film, { watch: false });
    assert.equal(page.error(), null);
    assert.equal(process.listenerCount("exit"), exitListenersBefore);
    const maps = readdirSync(join(page.dir, "_studio")).filter((f) => f.endsWith(".js.map"));
    assert.ok(maps.length > 0, "expected .js.map files when LIVE_SOURCEMAP=1");
  } finally {
    if (prevSourcemap === undefined) delete process.env.LIVE_SOURCEMAP;
    else process.env.LIVE_SOURCEMAP = prevSourcemap;
    await page?.close();
    film?.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
