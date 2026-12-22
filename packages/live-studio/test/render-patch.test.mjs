import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { STUDIO } from "../src/film.mjs";
import { staleVideo } from "../src/stale.mjs";

const RENDER = join(STUDIO, "render.mjs");
const vaultShell = resolve(
  STUDIO,
  "../../vault/tools/chrome-headless-shell/chrome-headless-shell.exe",
);
const chrome = [
  process.env.CHROME,
  vaultShell,
  String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`,
].find((p) => p && existsSync(p));

const COLOR_SCENE = `import * as THREE from "three";
export const DURATION = 10, SHOTS_OUT = [];
export const buildScene = async (canvas: HTMLCanvasElement, W: number, H: number) => {
  const renderer = new THREE.WebGLRenderer({ canvas });
  renderer.setSize(W, H, false);
  renderer.setClearColor((await (await fetch("/color.txt")).text()).trim());
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  return () => renderer.render(scene, camera);
};`;

const filmDir = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "render-patch-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 15, retryDelay: 150 }));
  return dir;
};

const renderIn =
  (dir) =>
  (...args) =>
    spawnSync("bun", [RENDER, ...args], {
      cwd: dir,
      encoding: "utf8",
      timeout: 240_000,
      env: {
        ...process.env,
        LIVE_PROJECT: dir,
        LIVE_CHROME_SWIFTSHADER: "1",
        LIVE_GPU_LOCK: join(dir, "gpu.lock"),
      },
    });

const colorAt = (file, second) => {
  const r = spawnSync(
    "ffmpeg",
    [
      "-v", "error", "-ss", String(second), "-i", file, "-frames:v", "1", "-vf", "scale=1:1",
      "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
    ],
    { timeout: 30_000 },
  );
  assert.equal(r.status, 0, String(r.stderr));
  return r.stdout[0] > r.stdout[1] ? "red" : "green";
};

test("a patched draft's record says what the draft shows, whatever the chunk files hold", (t) => {
  if (!chrome) return t.skip("no headless Chrome (bun run setup:vault)");
  const dir = filmDir(t);
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), COLOR_SCENE);
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 10 }));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": { chrome } }));
  mkdirSync(join(dir, "assets/public"), { recursive: true });
  const paint = (color) => writeFileSync(join(dir, "assets/public/color.txt"), color);
  const render = renderIn(dir);
  const clip = (...args) => {
    const run = render("clip", "--chunk-seconds", "5", ...args);
    assert.equal(run.status, 0, run.stdout + run.stderr);
    return run.stdout;
  };
  const draft = join(dir, "renders/draft_video.mp4");
  const record = () => JSON.parse(readFileSync(`${draft}.review.json`, "utf8"));
  const [c1, c1Review] = ["c01.mp4", "c01.mp4.review.json"].map((n) => join(dir, "renders/chunks", n));

  paint("#00ff00");
  clip();
  assert.equal(record().oldChunks, undefined);

  paint("#ff0000");
  for (const file of [c1, c1Review]) {
    copyFileSync(file, `${file}.kept`);
    rmSync(file);
  }
  clip("--chunks", "0");

  const patched = clip("--span", "6,7", "--patch");
  assert.equal(colorAt(draft, 1), "green");
  assert.deepEqual(record().oldChunks, [0, 1]);
  assert.match(patched, /chunks 0, 1 were drawn before the film's last change/);

  for (const file of [c1, c1Review]) copyFileSync(`${file}.kept`, file);
  const joined = clip("--chunks", "0");
  assert.match(joined, /chunk 1 was drawn before the film's last change/);
  assert.match(joined, /also drops what render clip --patch put in at heard 5\.00-7\.00 s/);

  clip();
  assert.equal(record().oldChunks, undefined);
  clip("--span", "6,7", "--samples", "4", "--patch");
  assert.equal(record().oldChunks, undefined);
  assert.equal(record().samples, 1);

  const hidden = render("clip", "--span", "6,7", "--hide", "cube", "--patch");
  assert.equal(hidden.status, 2, hidden.stdout);
  assert.match(hidden.stderr, /--patch/);
});

test("render clean --spans removes the folder a killed patch leaves", (t) => {
  const dir = filmDir(t);
  const left = join(dir, "renders/.patch-AbC123");
  mkdirSync(left, { recursive: true });
  writeFileSync(join(left, "stretch.mp4"), "half");
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });

  const run = renderIn(dir)("clean", "--spans");

  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(existsSync(left), false);
});

test("a draft joined from spans is reported older than an edit made after they were drawn", (t) => {
  const dir = filmDir(t);
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "renders"));
  const hoursAgo = (file, hours) => {
    const at = Date.now() / 1000 - hours * 3600;
    utimesSync(file, at, at);
  };
  for (const name of ["span_0-1.mp4", "span_1-2.mp4"]) {
    const made = spawnSync(
      "ffmpeg",
      [
        "-v", "error", "-f", "lavfi", "-i", "color=c=red:s=64x64:r=30:d=1", "-pix_fmt", "yuv420p",
        join(dir, "renders", name),
      ],
      { timeout: 30_000 },
    );
    assert.equal(made.status, 0, String(made.stderr));
    hoursAgo(join(dir, "renders", name), 2);
  }
  hoursAgo(join(dir, "src/scene.ts"), 1);

  const run = renderIn(dir)("clip", "--join-spans");

  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(staleVideo(dir, join(dir, "renders/draft_video.mp4"))?.message ?? "fresh", /older than src/);
});
