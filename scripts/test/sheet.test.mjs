import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { mediaFixture } from "./media-fixture.mjs";

const SHEET = resolve(dirname(fileURLToPath(import.meta.url)), "../review/sheet.py");
const media = mediaFixture();

const makeFilm = (t, cuts = [], video = "renders/draft_video.mp4") => {
  const dir = mkdtempSync(join(tmpdir(), "sheet-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "renders/chunks"), { recursive: true });
  mkdirSync(join(dir, "renders/final_chunks"));
  media(join(dir, video), [
    "-f",
    "lavfi",
    "-i",
    "testsrc2=s=160x90:r=15:d=3",
    "-pix_fmt",
    "yuv420p",
  ]);
  writeFileSync(join(dir, "renders/cuts.json"), JSON.stringify(cuts));
  utimesSync(join(dir, "renders/cuts.json"), 1000, 1000);
  const run = (...args) =>
    spawnSync("python", [SHEET, ...args], { cwd: dir, encoding: "utf8", timeout: 60000 });
  return Object.assign(run, { dir });
};

const makePng = (out, script, ...args) => {
  const r = spawnSync("python", ["-c", script, out, ...args], { encoding: "utf8", timeout: 15000 });
  assert.equal(r.status, 0, r.stderr);
};

test("sheet cut N resolves shots, transition, fallback without edit.json, broken metadata, and stale checks", (t) => {
  const run = makeFilm(t, [1, 2]);
  mkdirSync(join(run.dir, "src/timeline"), { recursive: true });
  writeFileSync(join(run.dir, "src/scene.ts"), "export const DURATION = 3;");
  utimesSync(join(run.dir, "src/scene.ts"), 1000, 1000);

  const noEdit = run("renders/draft_video.mp4", "cut", "1");
  assert.equal(noEdit.status, 0, noEdit.stdout + noEdit.stderr);
  assert.match(noEdit.stdout, /bun run render stills --at 2 --list/);
  assert.doesNotMatch(noEdit.stdout, /bun run at 2/);

  writeFileSync(join(run.dir, "src/edit.json"), '{"end":3}');
  writeFileSync(
    join(run.dir, "package.json"),
    JSON.stringify({ "live-studio": { shotsTimeline: "src/timeline/shots.json" } }),
  );
  writeFileSync(
    join(run.dir, "src/timeline/shots.json"),
    JSON.stringify([
      { t: 0, name: "wide on the door" },
      { t: 1, name: "his hand" },
      { t: 2, name: "the hall", transition: { fx: "dissolve", len: 0.5 } },
    ]),
  );
  for (const f of ["src/edit.json", "package.json", "src/timeline/shots.json"]) {
    utimesSync(join(run.dir, f), 1000, 1000);
  }
  const cut = run("renders/draft_video.mp4", "cut", "1");
  assert.equal(cut.status, 0, cut.stdout + cut.stderr);
  assert.match(
    cut.stdout,
    /cut 1 at 2\.00 s: from shot 1 "his hand" into shot 2 "the hall", dissolve 0\.5 s \(src\/timeline\/shots\.json \[2\]\.transition\)/,
  );
  assert.match(cut.stdout.trim().split(/\r?\n/).at(-1), /^next: open it to look; bun run at 2 names every row that places it/);
});

test("sheet resolves chunk clocks from renders/chunks/c02.mp4", (t) => {
  const chunk = makeFilm(t, [10, 61, 62], "renders/chunks/c02.mp4");
  const shots = chunk("renders/chunks/c02.mp4", "shots");
  assert.equal(shots.status, 0, shots.stdout + shots.stderr);
  assert.match(shots.stdout, /60\.5s, 61\.5s, 62\.5s/);
});

test("sheet resolves span and manual --start clocks while keeping custom subfolders at 0", (t) => {
  const span = makeFilm(t, [10.1], "renders/span_10.0144-13.0144.mp4");
  const spanCut = span("renders/span_10.0144-13.0144.mp4", "cut", "0");
  assert.equal(spanCut.status, 0, spanCut.stdout + spanCut.stderr);
  assert.match(spanCut.stdout, /10\.0144s, 10\.05s, 10\.15s, 10\.25s, 10\.45s/);

  mkdirSync(join(span.dir, "renders/my_chunks"));
  copyFileSync(
    join(span.dir, "renders/span_10.0144-13.0144.mp4"),
    join(span.dir, "renders/my_chunks/c02.mp4"),
  );
  const custom = span("renders/my_chunks/c02.mp4", "1");
  assert.equal(custom.status, 0, custom.stdout + custom.stderr);
  assert.doesNotMatch(custom.stdout, /film seconds from/);

  const manual = span("renders/my_chunks/c02.mp4", "1:01", "--start", "1:00");
  assert.equal(manual.status, 0, manual.stdout + manual.stderr);
  assert.match(manual.stdout, /manual seconds from 60 s on \(--start\)/);
});

test("sheet refuses missing files, invalid timestamps, --start without video, huge spans, and bad cuts.json without tracebacks", (t) => {
  const run = makeFilm(t, []);
  assert.equal(run().status, 2);
  assert.match(run().stderr, /no renders\/still_\*\.jpg/);

  for (const args of [
    ["renders/nope.mp4", "1"],
    ["renders/draft_video.mp4", "0:75"],
    ["--start", "60"],
    ["a.png", "--start", "60"],
  ]) {
    const r = run(...args);
    assert.equal(r.status, 2, args.join(" "));
  }

  for (const badCuts of ["[1,", '{"1": 2}', "[1, -2]"]) {
    writeFileSync(join(run.dir, "renders/cuts.json"), badCuts);
    const r = run("renders/draft_video.mp4", "shots");
    assert.equal(r.status, 1, badCuts);
    assert.doesNotMatch(r.stderr, /Traceback/);
    assert.match(r.stderr, /renders\/cuts\.json is no list of seconds/);
  }

  writeFileSync(join(run.dir, "renders/cuts.json"), "[1, 2]");
  utimesSync(join(run.dir, "renders/cuts.json"), 1000, 1000);
  writeFileSync(join(run.dir, "package.json"), "{not-json");
  utimesSync(join(run.dir, "package.json"), 1000, 1000);
  const brokenPkg = run("renders/draft_video.mp4", "cut", "1");
  assert.equal(brokenPkg.status, 0, brokenPkg.stdout + brokenPkg.stderr);
  assert.doesNotMatch(brokenPkg.stderr, /Traceback/);

  const huge = makeFilm(t, [], "renders/span_9999999-9999999.mp4");
  const rHuge = huge("renders/span_9999999-9999999.mp4", "1");
  assert.equal(rHuge.status, 2);
  assert.doesNotMatch(rHuge.stderr, /Traceback/);
});

test("sheet vs --pairs crops the DIFF panel and --ref pairs stills beside reference video", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sheet-pairs-ref-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "renders"));
  mkdirSync(join(dir, "references"));

  for (const name of ["vs_still_1s.jpg", "vs_still_2s.jpg"]) {
    makePng(
      join(dir, "renders", name),
      "from PIL import Image, ImageDraw; import sys\nim = Image.new('RGB', (294, 196), (24, 24, 28))\nd = ImageDraw.Draw(im)\nd.rectangle([0, 36, 89, 195], fill=(220, 40, 40))\nd.rectangle([102, 36, 191, 195], fill=(40, 40, 220))\nd.rectangle([204, 36, 293, 195], fill=(40, 220, 40))\nim.save(sys.argv[1], quality=95)",
    );
  }
  const pairs = spawnSync("python", [SHEET, "vs", "--pairs"], {
    cwd: dir,
    encoding: "utf8",
    timeout: 30000,
  });
  assert.equal(pairs.status, 0, pairs.stdout + pairs.stderr);
  const checkGreen = spawnSync(
    "python",
    [
      "-c",
      "from PIL import Image; import numpy as np, sys; arr = np.asarray(Image.open(sys.argv[1]).convert('RGB')); print(int(((arr[:,:,1] > 170) & (arr[:,:,0] < 90) & (arr[:,:,2] < 90)).sum()))",
      join(dir, "renders/sheet_vs_0.jpg"),
    ],
    { encoding: "utf8", timeout: 15000 },
  );
  assert.equal(Number(checkGreen.stdout.trim()), 0);

  media(join(dir, "references/ref.mp4"), [
    "-f",
    "lavfi",
    "-i",
    "color=c=red:s=180x320:r=30:d=3",
    "-pix_fmt",
    "yuv420p",
  ]);
  for (const name of ["still_0.5s.jpg", "still_1.5s.jpg"]) {
    makePng(
      join(dir, "renders", name),
      "from PIL import Image, ImageDraw; import sys\nim = Image.new('RGB', (180, 340), (30, 80, 220))\nImageDraw.Draw(im).rectangle([0, 320, 179, 339], fill=(10, 10, 10))\nim.save(sys.argv[1], quality=95)",
    );
  }

  const rExt = spawnSync(
    "python",
    [SHEET, "renders/still_0.5s.jpg", "renders/still_1.5s.jpg", "--out", "renders/temp_grid"],
    { cwd: dir, encoding: "utf8", timeout: 30000 },
  );
  assert.equal(rExt.status, 0, rExt.stdout + rExt.stderr);
  assert.equal(
    spawnSync("python", ["-c", "from PIL import Image; import sys; Image.open(sys.argv[1]).verify()", join(dir, "renders/temp_grid.jpg")]).status,
    0,
  );

  const rRef = spawnSync(
    "python",
    [SHEET, "--ref", "references/ref.mp4", "--out", "renders/paired_vs.jpg"],
    { cwd: dir, encoding: "utf8", timeout: 30000 },
  );
  assert.equal(rRef.status, 0, rRef.stdout + rRef.stderr);
  const checkRgb = spawnSync(
    "python",
    [
      "-c",
      "from PIL import Image; import numpy as np, json, sys; arr = np.asarray(Image.open(sys.argv[1]).convert('RGB')); print(json.dumps({'red': int(((arr[:,:,0] > 180) & (arr[:,:,1] < 80) & (arr[:,:,2] < 80)).sum()), 'blue': int(((arr[:,:,2] > 180) & (arr[:,:,0] < 80)).sum())}))",
      join(dir, "renders/paired_vs.jpg"),
    ],
    { encoding: "utf8", timeout: 15000 },
  );
  const counts = JSON.parse(checkRgb.stdout);
  assert.ok(counts.red > 5000 && counts.blue > 5000);
});

test("sheet --compare cuts a draft's time strip, so both panels come out the same size", (t) => {
  const run = makeFilm(t);
  writeFileSync(join(run.dir, "package.json"), '{"live-studio":{"ratio":"9:16"}}');
  mkdirSync(join(run.dir, "references"));
  const source = (file, filter) =>
    media(join(run.dir, file), [
      "-y",
      "-f",
      "lavfi",
      "-i",
      filter,
      "-pix_fmt",
      "yuv420p",
      "-t",
      "1",
    ]);
  source("renders/draft_video.mp4", "color=green:s=90x160:r=15,pad=90:168:0:0:white");
  source("references/ref.mp4", "color=red:s=90x160:r=15");

  const res = run("renders/draft_video.mp4", "0.5", "--compare", "references/ref.mp4");
  assert.equal(res.status, 0, res.stdout + res.stderr);

  const [ref, ours] = JSON.parse(
    spawnSync(
      "python",
      [
        "-c",
        "import json,sys; from PIL import Image; im=Image.open(sys.argv[1]).convert('RGB'); row=[im.getpixel((x,im.height//2)) for x in range(im.width)]\nprint(json.dumps([sum(r>150 and g<90 for r,g,b in row), sum(g>80 and r<90 for r,g,b in row)]))",
        join(run.dir, "renders/sheet_compare_draft_video.jpg"),
      ],
      { encoding: "utf8", timeout: 15000 },
    ).stdout,
  );
  assert.ok(Math.abs(ref - ours) <= 3, `REF is ${ref} px wide, OURS ${ours} px`);
});

test("sheet counts no cut where the lens runs straight through a shot row", (t) => {
  const run = makeFilm(t);
  const video = join(run.dir, "renders/draft_video.mp4");
  const { size, mtimeMs } = statSync(video);
  writeFileSync(`${video}.review.json`, JSON.stringify({ cuts: [1, 2], runsOn: [2], size, mtimeMs: Math.trunc(mtimeMs) }));
  const shots = run("renders/draft_video.mp4", "shots");
  assert.equal(shots.status, 0, shots.stdout + shots.stderr);
  assert.match(shots.stdout, /^2 shots between the render's cuts/m);
  assert.match(run("renders/draft_video.mp4", "cut", "1").stderr, /cut takes a number 0-0 \(1 in the render\)/);
});
