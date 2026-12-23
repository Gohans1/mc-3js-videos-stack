import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SHEET = resolve(dirname(fileURLToPath(import.meta.url)), "../review/sheet.py");

const makeImages = (specs) => {
  for (const spec of specs) mkdirSync(dirname(spec.file), { recursive: true });
  const script =
    "import json,sys; from PIL import Image\nfor i in json.loads(sys.argv[1]): Image.new(i.get('mode','RGB'),(i['w'],i['h']),tuple(i['color'])).save(i['file'])";
  const res = spawnSync("python", ["-c", script, JSON.stringify(specs)], { encoding: "utf8", timeout: 15000 });
  assert.equal(res.status, 0, res.stderr);
};

const inspectSheet = (file) => {
  const script = [
    "import json,sys; from PIL import Image; im=Image.open(sys.argv[1]); w,h=im.size; rgb=im.convert('RGB')",
    "px=lambda nx,ny: list(rgb.getpixel((int(w*nx),int(h*ny))))",
    "print(json.dumps({'format':im.format,'w':w,'tl':px(0.25,0.22),'tr':px(0.75,0.22),'bl':px(0.25,0.72),'br':px(0.75,0.72)}))",
  ].join("\n");
  const res = spawnSync("python", ["-c", script, file], { encoding: "utf8", timeout: 15000 });
  assert.equal(res.status, 0, res.stderr);
  return JSON.parse(res.stdout);
};

test(
  "sheet renders RGBA PNG/JPG/JPEG/WEBP grids into renders/sheet_custom.jpg and supports custom --out formats",
  { timeout: 30000 },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), "sheet-images-grid-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    makeImages([
      { file: join(dir, "renders/view_red_4s.png"), w: 320, h: 180, color: [220, 30, 30, 220], mode: "RGBA" },
      { file: join(dir, "renders/view_green_4s.jpg"), w: 320, h: 180, color: [30, 210, 40] },
      { file: join(dir, "renders/view_blue_4s.jpeg"), w: 180, h: 320, color: [30, 60, 230] },
      { file: join(dir, "renders/view_yellow_4s.webp"), w: 320, h: 180, color: [235, 220, 30] },
    ]);
    const res = spawnSync(
      "python",
      [SHEET, "renders/view_red_4s.png", "renders/view_green_4s.jpg", "renders/view_blue_4s.jpeg", "renders/view_yellow_4s.webp"],
      { cwd: dir, encoding: "utf8", timeout: 25000 },
    );
    assert.equal(res.status, 0, res.stderr);
    const info = inspectSheet(join(dir, "renders/sheet_custom.jpg"));
    assert.equal(info.format, "JPEG");
    assert.ok(info.tl[0] > 160 && info.tr[1] > 170 && info.bl[2] > 180 && info.br[0] > 180);

    const webp = spawnSync("python", [SHEET, "renders/view_red_4s.png", "--out", "renders/grids/solo.webp"], {
      cwd: dir,
      encoding: "utf8",
      timeout: 20000,
    });
    assert.equal(webp.status, 0, webp.stderr);
    assert.ok(existsSync(join(dir, "renders/grids/solo.webp")));
  },
);

test(
  "sheet enforces --out path containment and supports numeric vs sorting and --per-sheet pagination",
  { timeout: 30000 },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), "sheet-images-sec-"));
    const outside = mkdtempSync(join(tmpdir(), "sheet-images-outside-"));
    t.after(() => {
      rmSync(dir, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    });

    makeImages([
      { file: join(dir, "renders/vs_still_10s.jpg"), w: 320, h: 180, color: [30, 200, 50] },
      { file: join(dir, "renders/vs_still_2.5s.jpg"), w: 320, h: 180, color: [220, 40, 40] },
      { file: join(dir, "renders/vs_still_46s.jpg"), w: 320, h: 180, color: [40, 70, 220] },
    ]);

    const escapePath = join(outside, "escaped.jpg");
    for (const badOut of ["../escaped.jpg", "renders/../../escaped.jpg", escapePath, "renders"]) {
      const bad = spawnSync("python", [SHEET, "renders/vs_still_10s.jpg", "--out", badOut], {
        cwd: dir,
        encoding: "utf8",
        timeout: 15000,
      });
      assert.equal(bad.status, 2);
      assert.doesNotMatch(bad.stderr, /Traceback/);
    }
    assert.equal(existsSync(escapePath), false);

    const vs = spawnSync("python", [SHEET, "vs"], { cwd: dir, encoding: "utf8", timeout: 20000 });
    assert.equal(vs.status, 0, vs.stderr);
    assert.match(vs.stdout, /renders\/sheet_vs_0\.jpg {2}2\.5s, 10s, 46s/);

    const paged = spawnSync("python", [SHEET, "renders/vs_still_*.jpg", "--per-sheet", "2", "--out", "renders/audit.jpg"], {
      cwd: dir,
      encoding: "utf8",
      timeout: 20000,
    });
    assert.equal(paged.status, 0, paged.stderr);
    assert.ok(existsSync(join(dir, "renders/audit_0.jpg")) && existsSync(join(dir, "renders/audit_1.jpg")));
    assert.equal(existsSync(join(dir, "renders/audit.jpg")), false);
  },
);

test(
  "sheet supports --crop on image lists (clamped to bounds) and rejects --grid on image lists",
  { timeout: 30000 },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), "sheet-images-crop-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(join(dir, "renders"), { recursive: true });
    const mkSplit =
      "import sys; from PIL import Image\nim=Image.new('RGB',(200,100),(220,30,30))\nim.paste((30,60,230),(100,0,200,100))\nim.save(sys.argv[1])";
    assert.equal(spawnSync("python", ["-c", mkSplit, join(dir, "renders/split.png")], { encoding: "utf8" }).status, 0);

    const cropped = spawnSync(
      "python",
      [SHEET, "renders/split.png", "--crop", "100,0,300,150", "--out", "renders/cropped.jpg"],
      { cwd: dir, encoding: "utf8", timeout: 20000 },
    );
    assert.equal(cropped.status, 0, cropped.stderr);
    const info = inspectSheet(join(dir, "renders/cropped.jpg"));
    assert.ok(info.tl[2] > 180 && info.tl[0] < 60, `expected blue crop, got ${info.tl}`);

    const outside = spawnSync(
      "python",
      [SHEET, "renders/split.png", "--crop", "250,0,300,100"],
      { cwd: dir, encoding: "utf8", timeout: 20000 },
    );
    assert.equal(outside.status, 2);

    const badGrid = spawnSync(
      "python",
      [SHEET, "renders/split.png", "--grid", "50"],
      { cwd: dir, encoding: "utf8", timeout: 20000 },
    );
    assert.equal(badGrid.status, 2);
    assert.match(badGrid.stderr, /--grid/);
  },
);

test(
  "sheet --out, --per-sheet, and --crop without positional args default to numerically sorted renders/still_*.jpg",
  { timeout: 30000 },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), "sheet-default-stills-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    makeImages([
      { file: join(dir, "renders/still_29s.jpg"), w: 200, h: 100, color: [30, 60, 230] },
      { file: join(dir, "renders/still_2s.jpg"), w: 200, h: 100, color: [220, 30, 30] },
      { file: join(dir, "renders/still_10s.jpg"), w: 200, h: 100, color: [30, 210, 40] },
    ]);

    const custom = spawnSync("python", [SHEET, "--out", "renders/r16/cut_a.jpg"], {
      cwd: dir,
      encoding: "utf8",
      timeout: 20000,
    });
    assert.equal(custom.status, 0, custom.stderr);
    assert.match(custom.stdout, /renders\/r16\/cut_a\.jpg {2}still_2s, still_10s, still_29s/);
    assert.ok(existsSync(join(dir, "renders/r16/cut_a.jpg")));

    const paged = spawnSync("python", [SHEET, "--per-sheet", "2", "--out", "renders/paged.jpg"], {
      cwd: dir,
      encoding: "utf8",
      timeout: 20000,
    });
    assert.equal(paged.status, 0, paged.stderr);
    assert.ok(existsSync(join(dir, "renders/paged_0.jpg")) && existsSync(join(dir, "renders/paged_1.jpg")));

    const cropped = spawnSync("python", [SHEET, "--crop", "0,0,100,100"], {
      cwd: dir,
      encoding: "utf8",
      timeout: 20000,
    });
    assert.equal(cropped.status, 0, cropped.stderr);
    assert.ok(existsSync(join(dir, "renders/sheet_custom.jpg")));
  },
);

test("sheet --width sets the tile size of an image list", { timeout: 30000 }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sheet-images-width-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  makeImages([
    { file: join(dir, "renders/still_1s.jpg"), w: 90, h: 160, color: [200, 40, 40] },
    { file: join(dir, "renders/still_2s.jpg"), w: 90, h: 160, color: [40, 40, 200] },
  ]);
  const run = (args) => spawnSync("python", [SHEET, ...args], { cwd: dir, encoding: "utf8", timeout: 20000 });

  const res = run(["--width", "200"]);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(inspectSheet(join(dir, "renders/sheet_custom.jpg")).w, 2 * 200 + 3 * 4);
  assert.equal(run(["--width", "10"]).status, 2);
});

test("sheet reads a typed image name from the film subfolder bun was run from", { timeout: 30000 }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sheet-images-from-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const from = join(dir, "renders", "shots");
  makeImages([{ file: join(from, "frame_000.jpg"), w: 320, h: 180, color: [30, 210, 40] }]);
  const sheet = (file) =>
    spawnSync("python", [SHEET, file], {
      cwd: dir,
      env: { ...process.env, INIT_CWD: "", npm_config_local_prefix: from },
      encoding: "utf8",
      timeout: 25000,
    });

  const found = sheet("frame_000.jpg");
  assert.equal(found.status, 0, found.stderr);
  const missing = sheet("frame_001.jpg");
  assert.equal(missing.status, 2);
  assert.ok(missing.stderr.includes(join(from, "frame_001.jpg")), missing.stderr);
});
