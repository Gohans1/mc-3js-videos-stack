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
export const DURATION = 6, SHOTS_OUT = [];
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

const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const forget = (file, ...keys) => {
  const data = json(file);
  for (const key of keys) delete data[key];
  writeFileSync(file, JSON.stringify(data));
};

test("a patched draft's record says what the draft shows, whatever the chunk files hold", { timeout: 300_000 }, (t) => {
  if (!chrome) return t.skip("no headless Chrome (bun run setup:vault)");
  const dir = filmDir(t);
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), COLOR_SCENE);
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 6 }));
  const configure = (more) =>
    writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": { chrome, ...more } }));
  configure();
  mkdirSync(join(dir, "assets/public"), { recursive: true });
  const paint = (color) => writeFileSync(join(dir, "assets/public/color.txt"), color);
  const render = renderIn(dir);
  const clip = (...args) => {
    const run = render("clip", "--chunk-seconds", "5", ...args);
    assert.equal(run.status, 0, run.stdout + run.stderr);
    return run.stdout;
  };
  const draft = join(dir, "renders/draft_video.mp4");
  const record = () => json(`${draft}.review.json`);
  const chunk = (name) => [`${name}.mp4`, `${name}.mp4.review.json`].map((n) => join(dir, "renders/chunks", n));
  const copy = (from, to) => from.forEach((file, i) => copyFileSync(file, to[i]));
  const kept = chunk("c00").map((file) => `${file}.kept`);

  paint("#00ff00");
  clip();
  assert.equal(record().oldChunks, undefined);

  forget(`${draft}.review.json`, "pieces");
  for (const [, review] of [chunk("c00"), chunk("c01")]) forget(review, "frames", "filmStamp");
  const span = join(dir, "renders/span_5-6.mp4");
  writeFileSync(span, "kept");
  clip("--span", "5,6", "--samples", "4", "--patch");
  assert.equal(record().oldChunks, undefined);
  assert.equal(record().samples, 1);
  assert.equal(readFileSync(span, "utf8"), "kept");

  configure({ ratio: "9:16" });
  const refused = render("clip", "--chunk-seconds", "5", "--span", "5,6", "--patch");
  assert.equal(refused.status, 1, refused.stdout);
  assert.match(refused.stderr, /encoded differently/);
  assert.match(refused.stdout, /kept as renders\/span_5-6\.mp4, over the earlier file of that name/);
  assert.equal(colorAt(span, 0.5), "green");
  assert.equal(staleVideo(dir, span), null);
  assert.ok(existsSync(`${span}.review.json`));
  configure();

  paint("#ff0000");
  copy(chunk("c00"), kept);
  for (const file of chunk("c00")) rmSync(file);
  clip("--chunks", "1");
  const patched = clip("--span", "0,1", "--patch");
  assert.equal(colorAt(draft, 5.5), "green");
  assert.deepEqual(record().oldChunks, [0, 1]);
  assert.match(patched, /outside heard 0\.00-2\.00 s.*chunks 0, 1.*before judging the whole film/);

  paint("#0000ff");
  copy(chunk("c01"), chunk("c00"));
  const joined = clip("--chunks", "1");
  assert.match(joined, /⚠ chunk 0 holds another stretch of the film/);
  assert.match(joined, /also drops what render clip --patch put in at heard 0\.00-2\.00 s/);
  assert.deepEqual(record().oldChunks, [0, 1]);

  clip();
  assert.equal(record().oldChunks, undefined);

  const hidden = render("clip", "--span", "5,6", "--hide", "cube", "--patch");
  assert.equal(hidden.status, 2, hidden.stdout);
  assert.match(hidden.stderr, /--patch/);
});

test("a final joined from chunks of other sub-frames says so and does not pass as current", { timeout: 300_000 }, (t) => {
  if (!chrome) return t.skip("no headless Chrome (bun run setup:vault)");
  const dir = filmDir(t);
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), COLOR_SCENE);
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 6 }));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": { chrome } }));
  mkdirSync(join(dir, "assets/public"), { recursive: true });
  writeFileSync(join(dir, "assets/public/color.txt"), "#00ff00");
  const render = renderIn(dir);
  const final = (...args) => {
    const run = render("final", "--res", "1080", "--chunk-seconds", "5", ...args);
    assert.equal(run.status, 0, run.stdout + run.stderr);
    return run.stdout;
  };
  const video = join(dir, "renders/final_video.mp4");
  const record = () => json(`${video}.review.json`);

  final("--samples", "1");
  const mixed = final("--samples", "2", "--chunks", "1");
  assert.match(mixed, /⚠ chunk 0 was drawn with 1 sub-frames a frame, not this run's 2/);
  assert.match(mixed, /sub-frames a frame by chunk: 1, 2/);
  assert.deepEqual(record().oldChunks, [0]);
  assert.match(staleVideo(dir, video)?.message ?? "fresh", /other sub-frames \(0\)/);

  const advised = /bun run render final (.*) --chunks 0 redraws it/.exec(mixed);
  const redrawn = render("final", ...advised[1].split(" "), "--chunks", "0");
  assert.match(redrawn.stdout, /x1080, 2 sub-frames a frame/, redrawn.stdout + redrawn.stderr);
  assert.equal(record().oldChunks, undefined);
  assert.equal(staleVideo(dir, video), null);
});

test("render clean --spans removes what a killed patch leaves, not a running one's files", (t) => {
  const dir = filmDir(t);
  const left = join(dir, "renders/.patch-AbC123");
  mkdirSync(left, { recursive: true });
  writeFileSync(join(left, "stretch.mp4"), "half");
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
  const running = join(dir, `renders/.patch-${process.pid}.mp4`);
  writeFileSync(running, "being drawn");

  const run = renderIn(dir)("clean", "--spans");

  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(existsSync(left), false);
  assert.equal(existsSync(running), true);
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
