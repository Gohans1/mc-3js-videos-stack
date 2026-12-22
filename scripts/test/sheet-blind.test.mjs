import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const SHEET = resolve(import.meta.dirname, "../review/sheet.py");
const RED = [220, 30, 30];
const GREEN = [30, 200, 40];
const BLUE = [30, 60, 220];

const python = (code, ...args) => {
  const res = spawnSync("python", ["-c", code, ...args], { encoding: "utf8", timeout: 15000 });
  assert.equal(res.status, 0, res.stderr);
  return res.stdout;
};

const film = (t, stills) => {
  const dir = mkdtempSync(join(tmpdir(), "sheet-blind-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "renders/.prev"), { recursive: true });
  python(
    "import json,sys; from PIL import Image\nfor f,c in json.loads(sys.argv[1]): Image.new('RGB',(90,160),tuple(c)).save(f)",
    JSON.stringify(Object.entries(stills).map(([file, color]) => [join(dir, "renders", file), color])),
  );
  return dir;
};

const blind = (dir) =>
  spawnSync("python", [SHEET, "blind"], { cwd: dir, encoding: "utf8", timeout: 30000 });

const sideColors = (file, rows) =>
  JSON.parse(
    python(
      "import json,sys; from PIL import Image; im=Image.open(sys.argv[1]).convert('RGB'); w,h=im.size; n=int(sys.argv[2])\nprint(json.dumps([[im.getpixel((int(w*(c+x)/2),int(h*.4))) for x in (.25,.75)] for c in range(n)]))",
      file,
      String(rows),
    ),
  );

const near = (pixel, color) => pixel.every((v, i) => Math.abs(v - color[i]) < 12);

test("sheet blind pairs each changed still with its previous render, and the printed key says which side is new", (t) => {
  const dir = film(t, {
    "still_1s.jpg": GREEN,
    ".prev/still_1s.jpg": RED,
    "still_2s.jpg": BLUE,
    ".prev/still_2s.jpg": GREEN,
    "still_3s.jpg": RED,
    ".prev/still_3s.jpg": RED,
    "still_4s.jpg": BLUE,
  });
  const res = blind(dir);
  assert.equal(res.status, 0, res.stderr);

  const key = Object.fromEntries([...res.stdout.matchAll(/(\w+) new=([AB])/g)].map((m) => [m[1], m[2]]));
  assert.deepEqual(Object.keys(key), ["1s", "2s"]);
  assert.match(res.stdout, /same as the previous render: 3s/);
  assert.match(res.stdout, /no previous render: 4s/);

  const rows = sideColors(join(dir, "renders/sheet_blind.jpg"), 2);
  for (const [row, [name, fresh, old]] of [["1s", GREEN, RED], ["2s", BLUE, GREEN]].entries()) {
    const [a, b] = rows[row];
    const [newSide, oldSide] = key[name] === "A" ? [a, b] : [b, a];
    assert.ok(near(newSide, fresh), `${name} new side ${newSide}`);
    assert.ok(near(oldSide, old), `${name} old side ${oldSide}`);
  }
});

test("sheet blind shuffles the sides instead of keeping new on one side", (t) => {
  const stills = {};
  for (let i = 1; i <= 4; i++) {
    stills[`still_${i}s.jpg`] = GREEN;
    stills[`.prev/still_${i}s.jpg`] = RED;
  }
  const dir = film(t, stills);
  const sides = new Set();
  for (let run = 0; run < 6 && sides.size < 2; run++) {
    const res = blind(dir);
    assert.equal(res.status, 0, res.stderr);
    for (const m of res.stdout.matchAll(/new=([AB])/g)) sides.add(m[1]);
  }
  assert.equal(sides.size, 2);
});

test("sheet blind refuses when no still differs from its previous render", (t) => {
  const dir = film(t, { "still_1s.jpg": RED, ".prev/still_1s.jpg": RED });
  const res = blind(dir);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /render stills/);
});
