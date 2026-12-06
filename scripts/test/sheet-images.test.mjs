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
