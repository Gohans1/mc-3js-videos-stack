import assert from "node:assert/strict";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { STUDIO } from "../src/film.mjs";
import { staleVideo } from "../src/stale.mjs";
import { filmVideo } from "../src/video.mjs";
import { chrome, colorAt, COLOR_SCENE, filmDir, renderIn } from "./helpers/render-film.mjs";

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

  writeFileSync(`${draft}.review.json`, JSON.stringify({ ...record(), codeReadAt: 5 }));
  paint("#ff0000");
  copy(chunk("c00"), kept);
  for (const file of chunk("c00")) rmSync(file);
  clip("--chunks", "1");
  const patched = clip("--span", "0,1", "--patch");
  assert.equal(colorAt(draft, 5.5), "green");
  assert.equal(record().codeReadAt, 5);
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
