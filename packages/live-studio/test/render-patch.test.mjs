import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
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
import { filmVideo, writeRenderEvidence } from "../src/video.mjs";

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
  assert.match(clip("--span", "5,6"), /^next: bun run render clip --chunk-seconds 5 --span 5,6 --patch puts it/m);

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
  assert.match(refused.stdout, /kept as renders\/span_5-6_2\.mp4/);
  assert.equal(readFileSync(span, "utf8"), "kept");
  const spare = join(dir, "renders/span_5-6_2.mp4");
  assert.equal(colorAt(spare, 0.5), "green");
  assert.equal(filmVideo(dir, spare)?.start, 5);
  assert.ok(existsSync(`${spare}.review.json`));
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
  assert.doesNotMatch(joined, /⚠.*bun run render/);
  assert.match(joined, /^next: bun run render clip --chunk-seconds 5 --chunks 0.*redraws what the warnings above name/m);
  assert.match(joined, /also drops what render clip --patch put in at heard 0\.00-2\.00 s/);
  assert.deepEqual(record().oldChunks, [0, 1]);

  clip();
  assert.equal(record().oldChunks, undefined);

  const spans = readdirSync(join(dir, "renders")).filter((name) => name.startsWith("span_"));
  for (const name of spans) rmSync(join(dir, "renders", name));
  clip("--span", "0,6");
  paint("#00ff00");
  assert.match(clip("--join-spans"), /span_0-6\.mp4 was drawn before the film's last change/);
  clip("--span", "0,1", "--patch");
  const afterPatch = staleVideo(dir, draft)?.message ?? "fresh";
  assert.match(afterPatch, /older chunks/);
  assert.doesNotMatch(afterPatch, /span/);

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

  assert.match(
    final("--samples", "2", "--chunks", "1"),
    /^next: bun run render final --res 1080 --samples 2 --chunk-seconds 5 --chunks 0 draws/m,
  );
  final("--samples", "2");
  assert.equal(record().again, "bun run render final --res 1080 --samples 2 --chunk-seconds 5");
  const mixed = final("--samples", "1", "--chunks", "1");
  assert.match(mixed, /⚠ chunk 1 was drawn with 1 sub-frames a frame, not the finer ones' 2/);
  assert.match(mixed, /mixed sub-frames a frame: 2 and 1/);
  assert.doesNotMatch(mixed, /file to upload|⚠.*bun run/);
  assert.deepEqual(record().oldChunks, [1]);
  const advised = /^next: (bun run render final .* --chunks 1) redraws/m.exec(mixed)[1];
  assert.match(advised, /--samples 2 /);
  assert.ok(staleVideo(dir, video)?.message.includes(advised));

  const redrawn = render(...advised.split(" ").slice(3));
  assert.match(redrawn.stdout, /x1080, 2 sub-frames a frame/, redrawn.stdout + redrawn.stderr);
  assert.match(redrawn.stdout, /file to upload/);
  assert.equal(record().oldChunks, undefined);
  assert.equal(staleVideo(dir, video), null);

  const sizes = render("final", "--res", "1440", "--chunk-seconds", "5", "--samples", "2", "--chunks", "1").stdout;
  assert.match(sizes, /⚠ chunk 0 was drawn at 1920x1080, not at this final's 1440p/);
  assert.match(sizes, /joined .*\(1920x1080 and 2560x1440, /);
  assert.doesNotMatch(sizes, /before the film's last change|file to upload/);
  assert.match(sizes, /^next: bun run render final --res 1440 .*--chunks 0 redraws/m);
});

const spanFilm = (t, spans, end = Math.max(...spans.map(([name]) => Number(name.split("-")[1])))) => {
  const dir = filmDir(t);
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end }));
  mkdirSync(join(dir, "renders/final_spans"), { recursive: true });
  for (const [name, size, samples] of spans) {
    const file = join(dir, `renders/final_spans/${name}.mp4`);
    const made = spawnSync(
      "ffmpeg",
      [
        "-v", "error", "-f", "lavfi", "-i", `color=c=red:s=${size}:r=30:d=0.2`, "-preset", "ultrafast",
        "-pix_fmt", "yuv420p", file,
      ],
      { timeout: 60_000 },
    );
    assert.equal(made.status, 0, String(made.stderr));
    writeRenderEvidence(file, { samples });
  }
  const joinSpans = (...flags) => {
    const run = renderIn(dir)("final", ...flags, "--join-spans");
    assert.equal(run.status, 0, run.stdout + run.stderr);
    return run.stdout;
  };
  return { dir, joinSpans, video: join(dir, "renders/final_video.mp4") };
};

const commandsIn = (out) => /^next: (.*--join-spans)/m.exec(out)?.[1].split(", then ");
const spanRender = (flags, span) => `bun run render final${flags} --span ${span}`;
const rejoin = (flags) => `bun run render final${flags} --join-spans`;

test("a final joined from spans redraws what is off or missing, at the same flags", (t) => {
  const small = "1920x1080";
  const big = "2560x1440";
  const cases = [
    { flags: ["--samples", "8"], spans: [["0-1", big, 1], ["1-2", big, 1], ["2-3", big, 8]], redraw: ["0,1", "1,2"], printed: " --samples 8" },
    { flags: [], spans: [["0-1", big, 1], ["1-2", big, 1], ["2-3", big, 1]], redraw: ["0,1", "1,2", "2,3"], printed: "" },
    { flags: [], spans: [["0-1", small, 8], ["1-2", big, 8], ["2-3", small, 8]], redraw: ["0,1", "2,3"], printed: "" },
    { flags: ["--res", "1080"], spans: [["0-1", small, 1], ["1-2", small, 8], ["2-3", "1280x720", 8]], redraw: ["0,1", "2,3"], printed: " --res 1080" },
    { flags: [], spans: [["0-1", big, 8], ["2-3", big, 8]], redraw: ["1,2"], printed: "" },
    { flags: [], spans: [["1-2", big, 8], ["2-3", big, 8]], redraw: ["0,1"], printed: "" },
    { flags: [], spans: [["0-1", big, 8], ["1-2", big, 8]], end: 3, redraw: ["2,3"], printed: "" },
    { flags: [], spans: [["0-3", big, 8], ["1-2", big, 8]], redraw: ["0,1", "2,3"], printed: "" },
    { flags: ["--accept-pops"], spans: [["0-1", big, 8], ["1-2", big, 1]], redraw: ["1,2"], printed: " --accept-pops" },
  ];
  for (const { flags, spans, end, redraw, printed } of cases) {
    const film = spanFilm(t, spans.map(([span, size, samples]) => [`span_${span}`, size, samples]), end);
    const out = film.joinSpans(...flags);
    const expected = [...redraw.map((span) => spanRender(printed, span)), rejoin(printed)];
    assert.deepEqual(commandsIn(out), expected, out);
    assert.ok(staleVideo(film.dir, film.video)?.message.includes(expected.join(", then ")));
  }
});

test("a join of spans reports ready and next as JSON", (t) => {
  const film = spanFilm(t, [["span_0-1", "2560x1440", 1]]);

  const report = JSON.parse(film.joinSpans("--json"));

  assert.equal(report.ready, false);
  assert.equal(report.next, [spanRender("", "0,1"), rejoin("")].join(", then "));
});

test("spans older than the film are named at the join, and later by the stale check", (t) => {
  const film = spanFilm(t, [["span_0-1", "2560x1440", 8], ["span_1-2", "2560x1440", 8]]);
  assert.match(film.joinSpans(), /^next: bun run mix renders\/final_video\.mp4/m);
  const later = Date.now() / 1000 + 60;
  utimesSync(join(film.dir, "src/scene.ts"), later, later);
  const all = [spanRender("", "0,1"), spanRender("", "1,2"), rejoin("")].join(", then ");

  assert.ok(staleVideo(film.dir, film.video)?.message.includes(all));
  const out = film.joinSpans();
  assert.match(out, /⚠ span_0-1\.mp4, span_1-2\.mp4 were drawn before the film's last change/);
  assert.equal(commandsIn(out)?.join(", then "), all);
});

test("running the commands a span join prints ends in a final that is ready", { timeout: 600_000 }, (t) => {
  if (!chrome) return t.skip("no headless Chrome (bun run setup:vault)");
  const dir = filmDir(t);
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), COLOR_SCENE);
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 0.4 }));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": { chrome, renderRes: 1080 } }));
  mkdirSync(join(dir, "assets/public"), { recursive: true });
  writeFileSync(join(dir, "assets/public/color.txt"), "#00ff00");
  const render = (command) => {
    const run = renderIn(dir)(...command.split(" ").slice(3));
    assert.equal(run.status, 0, run.stdout + run.stderr);
    return run.stdout;
  };
  render("bun run render final --samples 1 --span 0,0.2");
  render("bun run render final --span 0.2,0.4");

  const commands = commandsIn(render(rejoin("")));

  assert.deepEqual(commands, [spanRender("", "0,0.2"), rejoin("")]);
  const last = commands.map(render).at(-1);
  assert.match(last, /^next: bun run mix renders\/final_video\.mp4/m);
  assert.equal(staleVideo(dir, join(dir, "renders/final_video.mp4")), null);
});

test("render clean --spans removes what a killed patch leaves, not a running one's files", (t) => {
  const dir = filmDir(t);
  const left = join(dir, "renders/.patch-AbC123");
  mkdirSync(left, { recursive: true });
  writeFileSync(join(left, "stretch.mp4"), "half");
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
  const running = join(dir, `renders/.patch-${process.pid}.mp4`);
  writeFileSync(running, "being drawn");
  writeFileSync(`${running}.review.json`, "{}");

  for (const flags of [["--spans"], []]) {
    const run = renderIn(dir)("clean", ...flags);
    assert.equal(run.status, 0, run.stdout + run.stderr);
  }

  assert.equal(existsSync(left), false);
  assert.equal(existsSync(running), true);
  assert.equal(existsSync(`${running}.review.json`), true);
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
  assert.match(run.stdout, /⚠ span_0-1\.mp4, span_1-2\.mp4 were drawn before the film's last change/);
  assert.match(staleVideo(dir, join(dir, "renders/draft_video.mp4"))?.message ?? "fresh", /older than src/);
});
