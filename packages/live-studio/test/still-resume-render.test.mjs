import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const STUDIO = join(dirname(fileURLToPath(import.meta.url)), "..");

test("stills already drawn from the same code are kept, a new moment and a code edit are drawn", { timeout: 180_000 }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "still-resume-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 15, retryDelay: 150 }));
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "node_modules"));
  symlinkSync(resolve(STUDIO, "../film-stage"), join(dir, "node_modules/film-stage"), process.platform === "win32" ? "junction" : "dir");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": {} }));
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(dir, "src/edit.json"), "utf8")), end: 5 }));
  const stills = (...args) => {
    const run = spawnSync("bun", [join(STUDIO, "render.mjs"), "stills", "--retries", "0", ...args], {
      cwd: dir,
      encoding: "utf8",
      timeout: 90_000,
      env: {
        ...process.env,
        LIVE_PROJECT: dir,
        LIVE_CHROME_SWIFTSHADER: "1",
        LIVE_CHROME_CACHE_DIR: join(dir, ".chrome-cache"),
      },
    });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    return run.stdout;
  };
  const pictures = () => readdirSync(join(dir, "renders")).filter((f) => f.endsWith(".jpg")).toSorted();

  assert.match(stills("--at", "1"), /wrote renders\/still_1s\.jpg/);

  const again = stills("--at", "1,2");
  assert.match(again, /kept 1 still already current.*renders\/still_1s\.jpg/);
  assert.match(again, /wrote renders\/still_2s\.jpg/);
  assert.deepEqual(pictures(), ["still_1s.jpg", "still_2s.jpg"]);

  const nothing = stills("--at", "1,2");
  assert.match(nothing, /kept 2 stills/);
  assert.doesNotMatch(nothing, /scene built|wrote renders/);

  assert.match(stills("--at", "1,2", "--redraw"), /wrote renders\/still_1s\.jpg renders\/still_2s\.jpg/);

  const scene = join(dir, "src/scene.ts");
  writeFileSync(scene, `${readFileSync(scene, "utf8")}\nconsole.log("edited");\n`);
  assert.doesNotMatch(stills("--at", "1,2"), /kept/);
});
